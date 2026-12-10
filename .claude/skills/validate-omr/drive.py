"""Drive the OMR service as the web app would, with the real homr reader.

Starts a stand-in web app on localhost (the one the service's own tests use,
so it follows the same contract), hands out the pages named on the command
line, runs the real `main()` of apps/omr/service.py, and prints a summary:
counts, timings and the kind of each failure. Never a note, never bar facts.

Run from the repo root (the first run downloads homr and its weights):

  uvx --python 3.11 --from 'homr[cpu]==0.7.1' python .claude/skills/validate-omr/drive.py --blank 2
  uvx --python 3.11 --from 'homr[cpu]==0.7.1' python .claude/skills/validate-omr/drive.py --image <page.png>

See SKILL.md for which images may be used and what the numbers mean.
"""

import argparse
import json
import os
import struct
import sys
import zlib


def blank_png(width, height):
    """A white page: no staves, so homr must answer that it found no music."""

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    row = b"\x00" + b"\xff" * width
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(row * height, 9))
        + chunk(b"IEND", b"")
    )


def bar_count(result):
    bars = result.get("bars")
    inner = bars.get("bars") if isinstance(bars, dict) else None
    return len(inner) if isinstance(inner, list) else None


def main():
    parser = argparse.ArgumentParser(description="Run the OMR service with the real reader against a stand-in app.")
    parser.add_argument("--blank", type=int, default=0, metavar="N", help="hand out N blank white pages")
    parser.add_argument("--image", action="append", default=[], metavar="PATH", help="hand out this page image (repeatable)")
    parser.add_argument("--service-dir", default="apps/omr", help="folder of service.py (default apps/omr)")
    parser.add_argument("--idle", type=int, default=3, metavar="SECONDS", help="idle time before the service stops (default 3)")
    parser.add_argument("--threads", type=int, default=2, help="ONNX threads a session (default 2)")
    parser.add_argument("--page-seconds", type=int, default=240, help="give a page up after this long (default 240)")
    args = parser.parse_args()
    if not args.blank and not args.image:
        parser.error("give --blank N or --image PATH")

    sys.path.insert(0, os.path.abspath(args.service_dir))
    import service
    import test_service

    pages = {"blank-%d" % (n + 1): blank_png(1240, 1754) for n in range(args.blank)}
    for n, path in enumerate(args.image):
        with open(path, "rb") as image:
            pages["image-%d" % (n + 1)] = image.read()

    app = test_service.FakeApp([test_service.job(page_id) for page_id in pages])
    handler = app.server.RequestHandlerClass

    def do_get(self):
        if not self._authorized():
            return
        app.downloads.append(self.path)
        self._answer(200, pages.get(self.path.split("file=")[-1], b""), "image/png")

    handler.do_GET = do_get

    # The service points descriptors 1 and 2 at /dev/null for good, so keep a
    # copy of stdout for the summary. Its own log lines still reach stderr.
    out = os.fdopen(os.dup(1), "w")
    code = service.main(
        {
            "OMR_SECRET": test_service.SECRET,
            "APP_URL": app.url,
            "IDLE_SECONDS": str(args.idle),
            "POLL_SECONDS": "1",
            "ORT_THREADS": str(args.threads),
            "PAGE_SECONDS": str(args.page_seconds),
        }
    )
    app.close()

    results = [
        {"page": r.get("fileId"), "ok": "bars" in r, "bars": bar_count(r), "error": r.get("error"), "ms": r.get("durationMs")}
        for r in app.results
    ]
    stopped = app.stopped[0] if app.stopped else {}
    summary = {
        "exit": code,
        "handedOut": len(pages),
        "downloads": len(app.downloads),
        "results": results,
        "stopped": {key: stopped.get(key) for key in ("pagesRead", "stopReason", "uptimeMs")},
        "unauthorized": app.unauthorized,
    }
    print(json.dumps(summary, indent=1), file=out, flush=True)
    answered = len(results) == len(pages)
    return 0 if code == 0 and answered and app.unauthorized == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
