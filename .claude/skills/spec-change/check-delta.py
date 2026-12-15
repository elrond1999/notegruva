#!/usr/bin/env python3
"""Check that every quoted "Was:" line in a change's delta.md is really in
docs/use-cases.md or docs/spec/*.md, word for word.

Usage, from the repo root:
  python3 .claude/skills/spec-change/check-delta.py docs/changes/<name>/delta.md

Prints each "> " line under a "Was:" that the documents do not hold, and exits 1
if there is one. Run it before showing the delta to the owner, and again before
folding it in (the documents may have moved on).

After folding in, check the other side:
  python3 .claude/skills/spec-change/check-delta.py --applied docs/changes/<name>/delta.md

It then reads the "> " lines under "Becomes:" and under an "### Added" heading
and lists the ones the documents do not hold: an entry applied by hand that
did not land, or was reworded. (The "Was:" lines are gone by then, so the plain
check reports them as not found. That is expected.)
"""
import glob
import sys


def main() -> int:
    applied = "--applied" in sys.argv[1:]
    paths = [a for a in sys.argv[1:] if a != "--applied"]
    if len(paths) != 1:
        print(__doc__)
        return 2
    if applied:
        return check_applied(paths[0])
    docs = "".join(open(f, encoding="utf-8").read() for f in ["docs/use-cases.md", *glob.glob("docs/spec/*.md")])
    lines = open(paths[0], encoding="utf-8").read().split("\n")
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


def check_applied(path: str) -> int:
    docs = "".join(open(f, encoding="utf-8").read() for f in ["docs/use-cases.md", *glob.glob("docs/spec/*.md")])
    in_new = False
    found = 0
    missing = 0
    for number, line in enumerate(open(path, encoding="utf-8").read().split("\n"), start=1):
        if line.startswith("Becomes:") or line.startswith("### Added"):
            in_new = True
            continue
        if line.startswith("#") or line.startswith("Was:"):
            in_new = False
            continue
        if in_new and line.startswith("> "):
            if line[2:].strip() in docs:
                found += 1
            else:
                missing += 1
                print(f"not in the documents, delta line {number}: {line[2:120]}")
    print(f"{found} new line(s) found, {missing} not found")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
