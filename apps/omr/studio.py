"""Read exactly one local page. Only the parent receives the MusicXML."""
import os
import sys
import tempfile
from pathlib import Path

from service import HomrReader, quiet_output


def main():
    with tempfile.TemporaryDirectory() as tmp:
        page = Path(tmp) / "page.png"
        page.write_bytes(sys.stdin.buffer.read())
        output = os.fdopen(os.dup(1), "wb")
        quiet_output()
        with output:
            result = HomrReader()(str(page))
            data = Path(result).read_bytes()
            output.write(data)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        os._exit(1)
