#!/usr/bin/env python3
"""Fold a change's delta.md into docs/use-cases.md and docs/spec/*.md.

Usage, from the repo root:
  python3 .claude/skills/spec-change/apply-delta.py docs/changes/<name>/delta.md [--write]

Dry run by default: prints what it would do. With --write it edits the files.

Reads each "## <file>" section and each "### ..." entry in it. Every pair of
"Was:" and "Becomes:" quote blocks ("> " lines) is a swap of that exact text;
an entry may hold several pairs. A "### Removed:" entry whose first quote
block has no "Was:" deletes that text, or swaps it for a quote block after
"Becomes:", "In its place:" or "In their place:". Anything else (an entry
written in prose, like "The paragraph that starts X becomes:") is listed as
MANUAL: apply it by hand. Run check-delta.py first; a "NOT FOUND" here means
the documents moved on since the delta was written.
"""
import re
import sys


def blocks(body: list[str]) -> list[tuple[str | None, str]]:
    out, mode, cur = [], None, []
    for line in body:
        if line.startswith("> "):
            cur.append(line[2:])
            continue
        if cur:
            out.append((mode, "\n".join(cur)))
            cur = []
        if line.startswith("Was:"):
            mode = "was"
        elif line.startswith("Becomes:") or re.search(r"In (its|their) place:", line):
            mode = "becomes"
        elif line.strip():
            mode = None
    if cur:
        out.append((mode, "\n".join(cur)))
    return out


def main() -> int:
    args = [a for a in sys.argv[1:] if a != "--write"]
    write = "--write" in sys.argv
    if len(args) != 1:
        print(__doc__)
        return 2
    docs: dict[str, str] = {}
    file, entries = None, []
    for line in open(args[0], encoding="utf-8").read().split("\n"):
        if line.startswith("## "):
            file = line[3:].strip()
        elif line.startswith("### "):
            entries.append({"file": file, "title": line[4:], "body": []})
        elif entries:
            entries[-1]["body"].append(line)
    problems = 0
    for e in entries:
        text = docs.setdefault(e["file"], open(e["file"], encoding="utf-8").read())
        bs = blocks(e["body"])
        swaps: list[tuple[str, str | None]] = []
        pending = None
        for mode, b in bs:
            if mode == "was":
                pending = b
            elif mode == "becomes" and pending is not None:
                swaps.append((pending, b))
                pending = None
        if e["title"].startswith("Removed") and not swaps and bs and bs[0][0] is None:
            after = next((b for m, b in bs[1:] if m == "becomes"), None)
            swaps.append((bs[0][1], after))
        if not swaps:
            print(f"MANUAL: {e['title']}")
            continue
        for old, new in swaps:
            if old not in text:
                status = "already applied" if new and new in text else "NOT FOUND"
                problems += status == "NOT FOUND"
                print(f"{status}: {e['title']}: {old[:70]}")
                continue
            if new is None:
                text = text.replace(old + "\n\n", "", 1) if old + "\n\n" in text else text.replace(old, "", 1)
            else:
                text = text.replace(old, new, 1)
            print(f"ok: {e['title']}")
        docs[e["file"]] = text
    if write:
        for f, t in docs.items():
            open(f, "w", encoding="utf-8").write(t)
    print(f"{problems} not found{'' if write else ' (dry run, --write to edit)'}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
