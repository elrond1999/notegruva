#!/usr/bin/env python3
"""Check that every quoted "Was:" line in a change's delta.md is really in
docs/use-cases.md or docs/spec/*.md, word for word.

Usage, from the repo root:
  python3 .claude/skills/spec-change/check-delta.py docs/changes/<name>/delta.md

Prints each "> " line under a "Was:" that the documents do not hold, and exits 1
if there is one. Run it before showing the delta to the owner, and again before
folding it in (the documents may have moved on).
"""
import glob
import sys


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    docs = "".join(open(f, encoding="utf-8").read() for f in ["docs/use-cases.md", *glob.glob("docs/spec/*.md")])
    lines = open(sys.argv[1], encoding="utf-8").read().split("\n")
    in_was = False
    missing = 0
    for number, line in enumerate(lines, start=1):
        if line.startswith("Was:"):
            in_was = True
            continue
        if line.startswith("Becomes:") or line.startswith("#"):
            in_was = False
            continue
        if in_was and line.startswith("> ") and line[2:].strip() not in docs:
            missing += 1
            print(f"not in the documents, delta line {number}: {line[2:120]}")
    print(f"{missing} quoted line(s) not found")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
