"""Tests of the service loop, with a stand-in for homr and a stand-in web app.

Run: cd apps/omr && python3 -m unittest test_service
Needs nothing but Python: no homr, no network beyond localhost.
"""

import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import service
from bar_facts import bar_facts

HERE = os.path.dirname(os.path.abspath(__file__))
TUNE_A = os.path.join(HERE, "fixtures", "tune-a.musicxml")
SECRET = "s3cret"
MACHINE = {"id": "m1", "region": "arn", "cpus": 2, "memoryMb": 4096}


class FakeApp:
    """The web app's four routes, on localhost. Records what the service sends."""

    def __init__(self, jobs, result_status=200, claim_status=200, stopped_status=200):
        self.jobs = list(jobs)
        self.result_status = result_status
        self.claim_status = claim_status
        self.stopped_status = stopped_status
        self.results = []
        self.stopped = []
        self.downloads = []
        self.unauthorized = 0
        app = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def _answer(self, status, body=b"{}", kind="application/json"):
                self.send_response(status)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _authorized(self):
                if self.headers.get("Authorization") == "Bearer " + SECRET:
                    return True
                app.unauthorized += 1
                self._answer(401)
                return False

            def _body(self):
                return json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))) or b"{}")

            def do_GET(self):
                if not self._authorized():
                    return
                app.downloads.append(self.path)
                self._answer(200, b"not really a png", "image/png")

            def do_POST(self):
                if not self._authorized():
                    return
                body = self._body()
                if self.path == "/api/omr/claim":
                    if app.claim_status != 200:
                        return self._answer(app.claim_status)
                    job = app.jobs.pop(0) if app.jobs else None
                    return self._answer(200, json.dumps({"job": job}).encode())
                if self.path == "/api/omr/result":
                    app.results.append(body)
                    return self._answer(app.result_status)
                if self.path == "/api/omr/stopped":
                    app.stopped.append(body)
                    return self._answer(app.stopped_status)
                self._answer(404)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = "http://127.0.0.1:%d" % self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


def job(file_id):
    return {"fileId": file_id, "image": "/api/omr/page?file=" + file_id}


class StandInReader:
    """Does what homr does to the folder: writes a MusicXML and a teaser image next to the page."""

    def __init__(self, fail_with=None, seconds=0):
        self.fail_with = fail_with
        self.seconds = seconds
        self.folders = []

    def __call__(self, image_path):
        folder = os.path.dirname(image_path)
        self.folders.append(folder)
        with open(os.path.join(folder, "page_teaser.png"), "wb") as teaser:
            teaser.write(b"a picture of the page")
        if self.seconds:
            time.sleep(self.seconds)
        if self.fail_with is not None:
            raise self.fail_with
        xml = os.path.join(folder, "page.musicxml")
        shutil.copyfile(TUNE_A, xml)
        return xml


class ServiceTest(unittest.TestCase):
    def setUp(self):
        self.workdir = tempfile.mkdtemp(prefix="omr-test-")
        self.log = io.StringIO()
        self._stream = service._log_stream
        service._log_stream = self.log
        self.apps = []

    def tearDown(self):
        service._log_stream = self._stream
        for app in self.apps:
            app.close()
        shutil.rmtree(self.workdir, ignore_errors=True)

    def fake(self, jobs, **kwargs):
        app = FakeApp(jobs, **kwargs)
        self.apps.append(app)
        return app

    def run_service(self, app, reader, secret=SECRET, **kwargs):
        options = {"idle_seconds": 0.15, "poll_seconds": 0.03, "page_seconds": 0, "machine": MACHINE, "workdir": self.workdir}
        options.update(kwargs)
        return service.serve(service.App(app.url, secret, timeout=5), reader, **options)

    def log_lines(self):
        return [json.loads(line) for line in self.log.getvalue().splitlines()]

    def test_reads_every_page_that_waits_then_stops_when_idle(self):
        app = self.fake([job("p1"), job("p2")])
        reason = self.run_service(app, StandInReader())
        self.assertEqual(reason, "idle")
        self.assertEqual([r["fileId"] for r in app.results], ["p1", "p2"])
        self.assertEqual(app.downloads, ["/api/omr/page?file=p1", "/api/omr/page?file=p2"])
        for result in app.results:
            self.assertEqual(result["bars"], bar_facts(TUNE_A))
            self.assertNotIn("error", result)
            self.assertEqual(result["machine"], MACHINE)
            self.assertIsInstance(result["durationMs"], int)
        self.assertEqual(len(app.stopped), 1)
        stopped = app.stopped[0]
        self.assertEqual((stopped["pagesRead"], stopped["stopReason"], stopped["machine"]), (2, "idle", MACHINE))
        self.assertGreater(stopped["uptimeMs"], 0)
        self.assertEqual(app.unauthorized, 0)

    def test_leaves_nothing_of_a_page_on_disk(self):
        reader = StandInReader()
        failing = StandInReader(fail_with=RuntimeError("x"))
        self.run_service(self.fake([job("p1")]), reader)
        self.run_service(self.fake([job("p2")]), failing)
        self.assertEqual(len(reader.folders + failing.folders), 2)
        for folder in reader.folders + failing.folders:
            self.assertFalse(os.path.exists(folder))
        self.assertEqual(os.listdir(self.workdir), [])

    def test_lifetime_includes_reader_initialization_and_idle_starts_after_it(self):
        app = self.fake([])
        now = 10.0

        def sleep(seconds):
            nonlocal now
            now += seconds

        reason = self.run_service(
            app, StandInReader(), started_at=3.0, clock=lambda: now, sleep=sleep,
            idle_seconds=2, poll_seconds=1,
        )
        self.assertEqual(reason, "idle")
        self.assertEqual(app.stopped[0]["uptimeMs"], 9000)

    def test_names_a_failure_by_its_kind_and_never_by_its_message(self):
        app = self.fake([job("p1"), job("p2")])
        reader = StandInReader(fail_with=ValueError("C4 quarter, D4 quarter: what the page says"))
        self.run_service(app, reader)
        self.assertEqual([(r["fileId"], r["error"]) for r in app.results], [("p1", "ValueError"), ("p2", "ValueError")])
        self.assertNotIn("bars", app.results[0])
        self.assertEqual(app.stopped[0]["pagesRead"], 0)
        self.assertNotIn("quarter", self.log.getvalue())
        self.assertNotIn("quarter", json.dumps(app.results))

    def test_names_the_two_ways_homr_says_a_page_has_no_music(self):
        self.assertEqual(service.failure_name(Exception("No staffs found")), "NoStaffs")
        self.assertEqual(service.failure_name(Exception("No noteheads or clefs found")), "NoNotes")
        self.assertEqual(service.failure_name(Exception("No staffs found on the page that says C4")), "Exception")
        self.assertEqual(service.failure_name(ValueError("No staffs found")), "ValueError")
        app = self.fake([job("cover")])
        self.run_service(app, StandInReader(fail_with=Exception("No staffs found")))
        self.assertEqual(app.results[0]["error"], "NoStaffs")

    def test_logs_page_ids_timings_and_failure_names_only(self):
        app = self.fake([job("p1"), job("p2")])
        service.serve(
            service.App(app.url, SECRET, timeout=5),
            StandInReader(),
            idle_seconds=0.1,
            poll_seconds=0.03,
            page_seconds=0,
            machine=MACHINE,
            workdir=self.workdir,
        )
        allowed = {"ts", "event", "fileId", "ms", "ok", "sent", "failure", "reason", "pages"}
        lines = self.log_lines()
        self.assertEqual([line["event"] for line in lines], ["page", "page", "stopped"])
        for line in lines:
            self.assertLessEqual(set(line), allowed)
        # Nothing of the bar facts is in the log.
        self.assertNotIn("rhythm", self.log.getvalue())
        self.assertNotIn("onsets", self.log.getvalue())

    def test_gives_up_a_page_that_takes_too_long(self):
        app = self.fake([job("slow")])
        self.run_service(app, StandInReader(seconds=3), page_seconds=1)
        self.assertEqual(app.results[0]["error"], "PageTimeout")
        self.assertLess(app.results[0]["durationMs"], 2500)

    def test_downloads_only_from_the_page_route_of_its_own_app(self):
        elsewhere = self.fake([])
        for image in [elsewhere.url + "/api/omr/page?file=p1", "/api/other?file=p1", "//evil.test/api/omr/page?file=p1", 7]:
            app = self.fake([{"fileId": "p1", "image": image}])
            self.run_service(app, StandInReader())
            self.assertEqual(app.downloads, [])
            self.assertEqual(app.results, [])
        self.assertEqual(elsewhere.downloads, [])
        self.assertIn("BadJob", self.log.getvalue())

    def test_stops_when_idle_even_if_the_app_cannot_be_reached_or_refuses(self):
        down = self.fake([])
        down.close()
        self.apps.remove(down)
        self.assertEqual(self.run_service(down, StandInReader()), "idle")
        refused = self.fake([job("p1")])
        self.assertEqual(self.run_service(refused, StandInReader(), secret="wrong"), "idle")
        self.assertEqual(refused.results, [])
        self.assertGreater(refused.unauthorized, 0)
        gone = self.fake([job("p1")], claim_status=404)
        self.assertEqual(self.run_service(gone, StandInReader()), "idle")
        self.assertEqual(gone.results, [])

    def test_stops_at_its_longest_life_with_pages_still_waiting(self):
        app = self.fake([job("p%d" % n) for n in range(50)])
        reason = self.run_service(app, StandInReader(seconds=0.05), max_life_seconds=0.2)
        self.assertEqual(reason, "max-life")
        self.assertLess(len(app.results), 50)
        self.assertEqual(app.stopped[0]["stopReason"], "max-life")

    def test_tries_an_answer_again_on_a_server_error_but_not_when_the_app_refuses_it(self):
        waits = []
        failing = self.fake([job("p1")], result_status=500)
        self.run_service(failing, StandInReader(), sleep=lambda s: waits.append(s) if s >= 1 else time.sleep(s))
        self.assertEqual(len(failing.results), 3)
        self.assertEqual(waits, [2, 4])
        self.assertEqual(failing.stopped[0]["pagesRead"], 0)
        refused = self.fake([job("p1")], result_status=409)
        self.run_service(refused, StandInReader())
        self.assertEqual(len(refused.results), 1)

    def test_a_stop_signal_ends_the_loop_and_still_reports_the_life(self):
        app = self.fake([job("p1"), job("p2")])

        class Stopping(StandInReader):
            def __call__(self, image_path):
                if len(self.folders) == 1:
                    raise service.Stop()
                return super().__call__(image_path)

        self.assertEqual(self.run_service(app, Stopping()), "signal")
        self.assertEqual([r["fileId"] for r in app.results], ["p1"])
        self.assertEqual(app.stopped[0]["stopReason"], "signal")
        self.assertEqual(os.listdir(self.workdir), [])

    def test_survives_a_failed_goodbye(self):
        app = self.fake([], stopped_status=500)
        self.assertEqual(self.run_service(app, StandInReader()), "idle")
        self.assertIn("stopped-not-sent", self.log.getvalue())


class MachineInfoTest(unittest.TestCase):
    def test_names_the_fly_machine(self):
        info = service.machine_info({"FLY_MACHINE_ID": "148e21", "FLY_REGION": "arn", "FLY_VM_MEMORY_MB": "4096"})
        self.assertEqual((info["id"], info["region"], info["memoryMb"]), ("148e21", "arn", 4096))
        self.assertGreaterEqual(info["cpus"], 1)
        self.assertNotIn("memoryMb", service.machine_info({}))


class MainTest(unittest.TestCase):
    def test_does_not_start_without_a_secret(self):
        stream, service._log_stream = service._log_stream, io.StringIO()
        try:
            self.assertEqual(service.main({"OMR_SECRET": "  "}), 1)
            self.assertIn("no-secret", service._log_stream.getvalue())
        finally:
            service._log_stream = stream


class QuietOutputTest(unittest.TestCase):
    def test_throws_away_everything_but_its_own_log_lines(self):
        script = (
            "import os, sys, service\n"
            "service.quiet_output()\n"
            "print('NOTES on stdout')\n"
            "print('NOTES on stderr', file=sys.stderr)\n"
            "os.write(1, b'NOTES from a native library\\n')\n"
            "os.write(2, b'NOTES from a native library\\n')\n"
            "service.log('page', fileId='p1', ms=12)\n"
            "raise RuntimeError('NOTES in a traceback')\n"
        )
        done = subprocess.run([sys.executable, "-c", script], cwd=HERE, capture_output=True, text=True, timeout=30)
        self.assertEqual(done.stdout, "")
        self.assertNotIn("NOTES", done.stderr)
        lines = [json.loads(line) for line in done.stderr.splitlines()]
        self.assertEqual([(line["event"], line["fileId"], line["ms"]) for line in lines], [("page", "p1", 12)])


if __name__ == "__main__":
    unittest.main()
