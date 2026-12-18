# Changes

Every change to what Notegruva does starts here, as markdown, before any code.

`docs/use-cases.md` (what and why) and `docs/spec/` (how) describe the system
as it is built today. A change folder describes one step away from that: why,
what the two documents will say afterwards, and the work to get there. When the
change is merged, its text is in the two documents and the folder is archived.

## When a change needs a folder

A folder is needed when the change alters what the two documents say:

- intended behavior or a user-facing workflow (`use-cases.md`)
- architecture, a data model, a pipeline rule or a vendor (`docs/spec/`)

No folder is needed when the documents stay true as they are:

- a bug fix that makes the code do what the documents already say
- a refactor, a dependency bump, a test, tooling
- copy, styling or layout with no change in workflow

Unsure? Ask: "would a reader of `use-cases.md` or `docs/spec/` be wrong after this
is merged?" If yes, make a folder.

## The folder

`docs/changes/<name>/`, where `<name>` is short kebab-case (`sftp-retry-limit`).
Copy `_template/`.

| file | holds |
|---|---|
| `proposal.md` | Why, what changes, what is out of scope, the decisions made and the open questions. |
| `delta.md` | The exact text to add, change or remove in `use-cases.md` and `docs/spec/`. |
| `tasks.md` | The work as a checklist, in order, each task small enough to check on its own. |

## The steps

1. **Propose.** Write `proposal.md` and `delta.md`. No code yet. Open questions
   go to the owner now, not during the build.
2. **Approve.** The owner reads the proposal and the delta and says yes. The
   yes is written in the folder: every open question moves to *Decisions*
   with the owner's answer, *Open questions* says `None.`, and
   `Status: approved`. A GitHub review or a merge alone is not the approval.
   A proposal merged on its own goes to `main` approved, so a later build PR
   never answers the owner's questions for them. Then write `tasks.md`.
3. **Build.** Work through `tasks.md` and tick each task as it is done. If the
   build shows the delta is wrong, fix the delta first, then the code. A change
   in behavior that the owner has not seen goes back to step 2.
4. **Fold in.** Apply `delta.md` to `use-cases.md` and `docs/spec/`, in the same
   PR as the code. The documents and the code must never disagree on `main`.
5. **Archive.** Move the folder to `archive/<YYYY-MM-DD>-<name>/` (the date it
   was folded in), also in the same PR. Set `Status: done`.

One PR holds the folder, the code, the folded-in documents and the move to the
archive. For a large change the proposal and delta may go in a PR of their own
first, so they can be reviewed before any code exists.

The **Change folders** check (`.github/workflows/change-folders.yml`) reads the
folders a PR touches. It is red while a folder is `proposed` or has open
questions, and when a PR archives a folder that `main` still holds as
`proposed`, leaves the template `tasks.md` or does not touch the documents.
Outside contributors: [`CONTRIBUTING.md`](../../CONTRIBUTING.md).

## Rules

- The delta is written as the text will stand in the document, not as a
  description of it. "Added" text must be ready to paste.
- Keep it small. A proposal over a page is usually two changes.
- A decision a reader would ask about (why not the obvious way, a risk we
  accept, something left out on purpose) goes under *Decisions* in the proposal,
  with the reason and the date.
- An archived folder is history. Never edit it to match later changes, and never
  read it to learn how the system works today: `use-cases.md` and `docs/spec/` say
  that.
- A dropped change is deleted, not archived. If the reasoning is worth keeping,
  move it to `docs/ideas/`.

## The other folders

- `docs/ideas/` holds ideas we have not committed to. An idea that becomes work
  becomes a change folder here. A proposal the owner puts off goes the other way:
  move its folder there and set `Status: parked`, so every folder here is one
  that is being worked on.
- `docs/plans/` and `docs/specs/` are from before this flow. They stay where
  they are because code and documents link to them. New work goes here.
