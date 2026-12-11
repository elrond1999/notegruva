"""The OMR service: reads the music on the pages the web app hands out.

A loop with no policy (docs/spec, *OMR service (Fly app)*):

  1. ask the web app for a page       POST /api/omr/claim
  2. download its cleaned image       GET  the path in the answer
  3. read it with homr, and reduce homr's MusicXML to bar facts (bar_facts.py)
  4. post the bar facts, or the name of the failure   POST /api/omr/result

It never sees an org, a note set or a title. After IDLE_SECONDS with nothing
to claim it tells the app how long it lived (POST /api/omr/stopped) and exits
0, which stops its Fly machine. The web app starts the machine again when it
queues pages.

What homr writes holds the notes of a licensed page: its MusicXML, the teaser
image, and its log, which prints every note. So each page is read in a temp
folder that is deleted right after, and everything homr and its libraries
print is thrown away (see `quiet_output`). This service logs page ids,
timings and the kind of a failure, never what was read.

Env: OMR_SECRET (required, the app's OMR_SECRET), APP_URL, IDLE_SECONDS,
MAX_LIFE_SECONDS, POLL_SECONDS, PAGE_SECONDS, ORT_THREADS.
"""

import json
import os
import shutil
import signal
import sys
import tempfile
import time
import urllib.error
import urllib.request

from bar_facts import bar_facts

DEFAULT_APP_URL = "https://app.notegruva.no"
IDLE_SECONDS = 120
# Like a worker: a machine that is still busy after this long stops anyway,
# and the cost watch (fly-cost-watch.yml) fails when one runs past 5 hours.
MAX_LIFE_SECONDS = 4 * 3600
POLL_SECONDS = 5
# A page that takes longer than this is given up. Under the app's 5 minutes
# for a lost claim, so the app hears the failure before it hands the page out
# again.
PAGE_SECONDS = 240
MAX_IMAGE_BYTES = 100 * 1024 * 1024
PAGE_PATH = "/api/omr/page?"

# homr's two ways of saying a page has no music it can read (a cover, a text
# page). Both are a plain `Exception`, so they are told apart by their fixed
# text. Any other failure is named by its class only.
KNOWN_FAILURES = {"No staffs found": "NoStaffs", "No noteheads or clefs found": "NoNotes"}

_log_stream = sys.stderr


class Stop(Exception):
    """The machine is asked to stop (SIGTERM, SIGINT)."""


class PageTimeout(Exception):
    """Reading one page took longer than PAGE_SECONDS."""


class BadJob(Exception):
    """The app's answer is not a job this service takes."""


def log(event, **fields):
    """One JSON line. Callers pass ids, timings and failure names only."""
    line = json.dumps({"ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "event": event, **fields})
    try:
        print(line, file=_log_stream, flush=True)
    except Exception:  # a closed log must not stop the reading
        pass


def quiet_output():
    """Send everything written to stdout and stderr to nowhere, for good.

    homr prints every note it reads, and its native libraries write to the
    file descriptors directly. This keeps a private copy of stderr for `log`
    and points descriptors 1 and 2 at /dev/null.
    """
    global _log_stream
    _log_stream = os.fdopen(os.dup(2), "w")
    sys.stdout.flush()
    sys.stderr.flush()
    null = os.open(os.devnull, os.O_WRONLY)
    os.dup2(null, 1)
    os.dup2(null, 2)
    os.close(null)


class App:
    """The web app's four routes for this service."""

    def __init__(self, url, secret, timeout=60):
        self.url = url.rstrip("/")
        self.secret = secret
        self.timeout = timeout

    def _open(self, method, path, body=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(self.url + path, data=data, method=method)
        request.add_header("Authorization", "Bearer " + self.secret)
        if data is not None:
            request.add_header("Content-Type", "application/json")
        return urllib.request.urlopen(request, timeout=self.timeout)

    def claim(self):
        """The next page to read, as {"fileId", "image"}, or None."""
        with self._open("POST", "/api/omr/claim", {}) as response:
            job = json.loads(response.read()).get("job")
        if job is None:
            return None
        file_id, image = job.get("fileId"), job.get("image")
        # The image is always this app's own page route: the secret goes
        # nowhere else, whatever the answer says.
        if not isinstance(file_id, str) or not isinstance(image, str) or not image.startswith(PAGE_PATH):
            raise BadJob()
        return {"fileId": file_id, "image": image}

    def download(self, path, destination):
        with self._open("GET", path) as response, open(destination, "wb") as out:
            left = MAX_IMAGE_BYTES
            while True:
                chunk = response.read(min(1 << 20, left + 1))
                if not chunk:
                    return
                left -= len(chunk)
                if left < 0:
                    raise ValueError("image too large")
                out.write(chunk)

    def result(self, body):
        with self._open("POST", "/api/omr/result", body) as response:
            response.read()

    def stopped(self, body):
        with self._open("POST", "/api/omr/stopped", body) as response:
            response.read()


def failure_name(error):
    """A short name for a failure. Never its message: that could quote the page."""
    if type(error) is Exception:
        known = KNOWN_FAILURES.get(str(error))
        if known is not None:
            return known
    return type(error).__name__


def machine_info(env=None):
    """This machine, for the cost rows the app writes. The app sets the group."""
    env = os.environ if env is None else env
    memory = env.get("FLY_VM_MEMORY_MB", "")
    info = {
        "id": env.get("FLY_MACHINE_ID", "local"),
        "region": env.get("FLY_REGION", "local"),
        "cpus": os.cpu_count() or 1,
    }
    if memory.isdigit():
        info["memoryMb"] = int(memory)
    return info


def read_page(app, reader, job, folder):
    """Bar facts of one claimed page, read in `folder`. The caller deletes the folder."""
    image = os.path.join(folder, "page.png")
    app.download(job["image"], image)
    return bar_facts(reader(image))


def _post_result(app, body, sleep, tries=3):
    for attempt in range(tries):
        try:
            app.result(body)
            return True
        except urllib.error.HTTPError as error:
            error.close()
            # 4xx: the app will not take this answer (the claim is gone).
            if 400 <= error.code < 500:
                return False
        except Exception:
            pass
        if attempt < tries - 1:
            sleep(2 * (attempt + 1))
    return False


def handle(app, reader, job, *, machine, clock=time.monotonic, sleep=time.sleep, workdir=None, page_seconds=PAGE_SECONDS):
    """Read one page and answer for it. Returns True when its bar facts were posted."""
    started = clock()
    body = {"fileId": job["fileId"]}
    failure = None

    def too_long(_signum, _frame):
        raise PageTimeout()

    # Everything homr writes about the page (MusicXML, a teaser image) lands
    # in this folder, which is deleted whatever happens.
    folder = tempfile.mkdtemp(prefix="omr-", dir=workdir)
    previous = signal.signal(signal.SIGALRM, too_long) if page_seconds else None
    try:
        try:
            if page_seconds:
                signal.alarm(page_seconds)
            body["bars"] = read_page(app, reader, job, folder)
        finally:
            # The alarm is off before the folder is deleted, so a late
            # timeout cannot cut the deleting short.
            if page_seconds:
                signal.alarm(0)
                signal.signal(signal.SIGALRM, previous)
    except Stop:
        raise
    except Exception as error:
        failure = failure_name(error)
        body.pop("bars", None)
        body["error"] = failure
    finally:
        shutil.rmtree(folder, ignore_errors=True)
    ms = round((clock() - started) * 1000)
    body["durationMs"] = ms
    body["machine"] = machine
    sent = _post_result(app, body, sleep)
    fields = {"fileId": job["fileId"], "ms": ms, "ok": failure is None, "sent": sent}
    if failure is not None:
        fields["failure"] = failure
    log("page", **fields)
    return failure is None and sent


def serve(
    app,
    reader,
    *,
    machine=None,
    idle_seconds=IDLE_SECONDS,
    max_life_seconds=MAX_LIFE_SECONDS,
    poll_seconds=POLL_SECONDS,
    page_seconds=PAGE_SECONDS,
    started_at=None,
    clock=time.monotonic,
    sleep=time.sleep,
    workdir=None,
):
    """Read pages until there has been nothing to do for a while. Returns why it stopped."""
    machine = machine_info() if machine is None else machine
    last_work = clock()
    started = last_work if started_at is None else started_at
    pages = 0
    reason = "idle"
    try:
        while True:
            if clock() - started >= max_life_seconds:
                reason = "max-life"
                break
            try:
                job = app.claim()
            except Stop:
                raise
            except Exception as error:
                if isinstance(error, urllib.error.HTTPError):
                    error.close()
                log("claim-failed", failure=type(error).__name__)
                job = None
            if job is None:
                if clock() - last_work >= idle_seconds:
                    reason = "idle"
                    break
                sleep(poll_seconds)
                continue
            if handle(app, reader, job, machine=machine, clock=clock, sleep=sleep, workdir=workdir, page_seconds=page_seconds):
                pages += 1
            last_work = clock()
    except Stop:
        reason = "signal"
    uptime_ms = round((clock() - started) * 1000)
    try:
        app.stopped({"uptimeMs": max(1, uptime_ms), "pagesRead": pages, "stopReason": reason, "machine": machine})
    except Exception as error:
        if isinstance(error, urllib.error.HTTPError):
            error.close()
        log("stopped-not-sent", failure=type(error).__name__)
    log("stopped", reason=reason, pages=pages, ms=uptime_ms)
    return reason


def cap_onnx_threads(threads):
    """Hold every ONNX session to `threads` threads.

    homr builds its sessions with the default options, which use every core
    and spin while waiting. It has no flag for it, so the session's
    constructor is wrapped before homr makes one.
    """
    import onnxruntime as ort

    original = ort.InferenceSession.__init__

    def init(self, path_or_bytes, sess_options=None, *args, **kwargs):
        if sess_options is None:
            sess_options = ort.SessionOptions()
        sess_options.intra_op_num_threads = threads
        sess_options.inter_op_num_threads = 1
        sess_options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        original(self, path_or_bytes, sess_options, *args, **kwargs)

    ort.InferenceSession.__init__ = init


class HomrReader:
    """Reads one page image with homr. Returns the path of the MusicXML it wrote."""

    def __init__(self, threads=2):
        if threads > 0:
            cap_onnx_threads(threads)
        from homr.main import ProcessingConfig, download_weights, process_image
        from homr.music_xml_generator import XmlGeneratorArguments

        # CPU only, no title OCR (the title is not ours to read here), no
        # debug files. The weights are in the image (Dockerfile); elsewhere
        # this downloads them once.
        download_weights(False, False, False)
        self._process = process_image
        self._config = ProcessingConfig(
            enable_debug=False,
            enable_cache=False,
            write_staff_positions=False,
            read_staff_positions=False,
            selected_staff=-1,
            transformer_use_gpu=False,
            segnet_use_gpu=False,
            coreml_encoder=False,
            title_detection=False,
        )
        self._arguments = XmlGeneratorArguments(False, None, None)

    def __call__(self, image_path):
        return self._process(image_path, self._config, self._arguments)


def _number(env, name, default):
    try:
        value = float(env.get(name, ""))
        return value if value > 0 else default
    except ValueError:
        return default


def main(env=None):
    started = time.monotonic()
    env = os.environ if env is None else env
    secret = env.get("OMR_SECRET", "").strip()
    if not secret:
        log("no-secret")
        return 1
    quiet_output()

    def stop(_signum, _frame):
        # Once is enough: a second signal must not cut the clean-up short.
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        raise Stop()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        reader = HomrReader(threads=int(_number(env, "ORT_THREADS", 2)))
        log("ready", ms=round((time.monotonic() - started) * 1000))
    except Stop:
        return 0
    except Exception as error:
        log("reader-failed", failure=type(error).__name__)
        return 1
    serve(
        App(env.get("APP_URL", "").strip() or DEFAULT_APP_URL, secret),
        reader,
        idle_seconds=_number(env, "IDLE_SECONDS", IDLE_SECONDS),
        max_life_seconds=_number(env, "MAX_LIFE_SECONDS", MAX_LIFE_SECONDS),
        poll_seconds=_number(env, "POLL_SECONDS", POLL_SECONDS),
        page_seconds=int(_number(env, "PAGE_SECONDS", PAGE_SECONDS)),
        started_at=started,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
