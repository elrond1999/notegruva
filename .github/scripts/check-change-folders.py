#!/usr/bin/env python3
"""Check the change folders a pull request touches (docs/changes/README.md).

Usage, from the repo root:
  python3 .github/scripts/check-change-folders.py <base ref> [<head ref>]

<base ref> is the branch the PR goes into, e.g. origin/main. <head ref> is
the PR's tip (default HEAD). The check reads only the folders the PR touches,
so old folders on main never fail a PR.

A proposal the owner approves goes to main approved: a later build PR cannot
approve it for them, so an archive of a folder that main still holds as
"proposed" fails.

An open folder (docs/changes/<name>/) must be approved before it is merged:
  - "Status: proposed" fails. The owner approves by setting
    "Status: approved" and moving every open question to *Decisions* with
    their answer. A GitHub review or a merge is not the approval.
  - "approved" or "building" with open questions left fails.

A folder the PR archives (docs/changes/archive/<date>-<name>/) must:
  - not be "Status: proposed" on the base branch (built on a proposal the
    owner never approved),
  - say "Status: done" and have no open questions,
  - have a real tasks.md, not the template,
  - come with a change to docs/use-cases.md or docs/spec/ in the same PR.

It never looks at code: whether a code change needs a folder is a judgement
(the local hook .claude/hooks/spec-change-gate.sh asks it in Claude sessions).

Exits 1 and prints one ::error:: line per problem when something fails.
"""
import re
import subprocess
import sys

CHANGES = "docs/changes/"
ARCHIVE = CHANGES + "archive/"
STATUSES = {"proposed", "approved", "building", "done"}
TEMPLATE_TASK = "<first piece of work>"


def git(*args: str) -> str:
    return subprocess.run(
        ["git", *args], check=True, capture_output=True, text=True
    ).stdout


def show(ref: str, path: str) -> str | None:
    """The file at ref, or None when it is not there."""
    result = subprocess.run(
        ["git", "show", f"{ref}:{path}"], capture_output=True, text=True
    )
    return result.stdout if result.returncode == 0 else None


def status_of(proposal: str) -> str | None:
    match = re.search(r"^Status:\s*(\w+)", proposal, re.MULTILINE)
    return match.group(1).lower() if match else None


def open_questions(proposal: str) -> list[str]:
    """The lines under "## Open questions", minus comments and a "None"."""
    lines: list[str] = []
    inside = False
    for line in proposal.splitlines():
        if line.startswith("## "):
            inside = line.strip().lower() == "## open questions"
            continue
        if not inside:
            continue
        text = re.sub(r"<!--.*?-->", "", line).strip().lstrip("-* ").strip()
        if text:
            lines.append(text)
    if lines and re.match(r"none\b", lines[0], re.IGNORECASE):
        return []
    if lines and lines[0].startswith("<") and lines[0].endswith(">"):
        return []  # the template's placeholder, nothing asked yet
    return lines


def main() -> int:
    if len(sys.argv) not in (2, 3):
        print(__doc__)
        return 2
    base_ref = sys.argv[1]
    head = sys.argv[2] if len(sys.argv) == 3 else "HEAD"
    base = git("merge-base", base_ref, head).strip()
    changed = git("diff", "--name-only", base, head).splitlines()

    folders: set[str] = set()
    for path in changed:
        if not path.startswith(CHANGES):
            continue
        parts = path.split("/")
        if parts[2] == "archive" and len(parts) > 4:
            folders.add("/".join(parts[:4]))
        elif parts[2] not in ("archive", "_template") and len(parts) > 3:
            folders.add("/".join(parts[:3]))
    touches_docs = any(
        p == "docs/use-cases.md" or p == "docs/spec.md" or p.startswith("docs/spec/")
        for p in changed
    )

    errors: list[tuple[str, str]] = []
    for folder in sorted(folders):
        proposal = show(head, f"{folder}/proposal.md")
        if proposal is None:
            continue  # deleted or moved away in this PR
        file = f"{folder}/proposal.md"
        status = status_of(proposal)
        questions = open_questions(proposal)
        if status not in STATUSES:
            errors.append((file, f"no valid Status line (one of {', '.join(sorted(STATUSES))})."))
            continue

        if not folder.startswith(ARCHIVE):
            if status == "proposed":
                errors.append((file, "waiting for the owner's approval. To approve: set "
                               "'Status: approved' and move each open question to "
                               "*Decisions* with the owner's answer."))
            elif questions:
                errors.append((file, f"'Status: {status}' but {len(questions)} open "
                               "question(s) left. Move each to *Decisions* with the "
                               "owner's answer, then write 'None.'."))
            continue

        # Archived in this PR, or edited after it was archived.
        name = re.sub(r"^\d{4}-\d{2}-\d{2}-", "", folder.split("/")[3])
        on_base = show(base, f"{CHANGES}{name}/proposal.md")
        if on_base is not None and status_of(on_base) == "proposed":
            errors.append((file, f"the proposal on the base branch ({CHANGES}{name}) "
                           "still says 'Status: proposed': the owner never approved "
                           "it. Approve it first (status and open questions), then build."))
        if status != "done":
            errors.append((file, f"archived with 'Status: {status}', should be 'done'."))
        if questions:
            errors.append((file, f"archived with {len(questions)} open question(s). "
                           "Each needs the owner's answer under *Decisions*."))
        tasks = show(head, f"{folder}/tasks.md")
        if tasks is None or TEMPLATE_TASK in tasks:
            errors.append((f"{folder}/tasks.md", "missing or still the template."))
        newly_archived = show(base, f"{folder}/proposal.md") is None
        if newly_archived and not touches_docs:
            errors.append((file, "archived without a change to docs/use-cases.md "
                           "or docs/spec/. Apply delta.md in this PR."))

    for file, message in errors:
        print(f"::error file={file}::{message}")
    if errors:
        print(f"\n{len(errors)} problem(s). The flow: docs/changes/README.md")
        return 1
    print(f"Checked {len(folders)} change folder(s): fine.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
