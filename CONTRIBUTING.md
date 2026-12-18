# Contributing to Notegruva

Thank you for helping. This page says how a change gets from an idea to `main`,
and the few rules that keep the project safe.

## Which kind of change is it?

Ask: would a reader of [`docs/use-cases.md`](docs/use-cases.md) or
[`docs/spec/`](docs/spec.md) be wrong after your change is merged?

- **No.** A bug fix that makes the code do what the documents already say, a
  refactor, a test, tooling, copy or styling. Open a pull request with the code.
- **Yes.** New or changed behavior, a workflow, a data model, a pipeline rule or
  a new vendor. This starts as a proposal in markdown, before any code. Read on.

## A change in behavior: propose, get approval, then build

The full rules are in [`docs/changes/README.md`](docs/changes/README.md). For an
outside contributor it takes two pull requests.

```
PR 1: proposal                          PR 2: build
───────────────                         ─────────────
docs/changes/<name>/                    code + tests
  proposal.md   Status: proposed        tasks.md ticked
  delta.md      exact new doc text      delta.md applied to use-cases.md, docs/spec/
  tasks.md      (template for now)      folder moved to docs/changes/archive/<date>-<name>/
        │                                Status: done
        ▼
owner answers the open questions
Status: approved   ──── merged ────▶   start PR 2 from the new main
```

### 1. Propose

Copy [`docs/changes/_template/`](docs/changes/_template/) to
`docs/changes/<name>/` (short kebab-case). Write `proposal.md` (why, what changes,
what is out of scope, open questions) and `delta.md` (the exact text to add,
change or remove in the two documents). Open a pull request with only that
folder.

The **Change folders** check on that pull request stays red with "waiting for
the owner's approval". That is expected.

### 2. Approval is written in the folder

The owner approves by answering every open question and recording it in the
proposal:

- each answer goes under *Decisions*, with the date,
- *Open questions* says `None.`,
- `Status: approved`.

The owner may push this to your branch or ask you to make the edits. When the
check is green, the proposal is approved and can be merged.

A GitHub "Approve" review or a merge alone is **not** an approval of the open
questions. If a question has no written answer, ask on the pull request. Don't
pick an answer yourself and build on it.

### 3. Build

Start a new branch from the current `main`, after the approved proposal is
merged. In the same pull request:

1. Write `tasks.md` and tick each task when it is done and tested.
2. If the build shows the delta is wrong, fix `delta.md` first. If that changes
   what the owner approved, ask again before you go on.
3. Apply `delta.md` to `docs/use-cases.md` and `docs/spec/`. The documents and
   the code must never disagree on `main`.
4. Set `Status: done` and move the folder to
   `docs/changes/archive/<YYYY-MM-DD>-<name>/`.

The check is red if the build archives a proposal that `main` still holds as
`proposed`, leaves open questions, keeps the template `tasks.md` or does not
touch the documents.

## Rules for every pull request

- **No real sheet music to an AI model.** Sheet music is licensed. A page image
  from a real set must never be sent to an AI model vendor: not by the code, and
  not by you while developing (no pasting a scan or a screenshot of the app with
  real pages into a chat assistant). Use synthetic pages in tests and in the
  pull request. See *Pages shown to a development agent* in
  [`docs/spec/organizations.md`](docs/spec/organizations.md).
- **No production ids or personal data.** The repository is public. Name a note
  set by its title, never by its id, in code, comments, docs and the pull
  request.
- **Stay up to date by rebasing.** To get new commits from `main` or solve a
  conflict, rebase on `origin/main`. Don't merge `main` into your branch.
- **Database changes.** The schema is applied at startup by the idempotent
  blocks in `apps/web/src/instrumentation.ts`, so every change needs one there.
  The `apps/web/drizzle/*.sql` files are for reference and for the tests: take
  the next free number from `main` when you rebase.
- **Tests.** Run `pnpm test`. A test that runs OCR or heavy pixel work on a page
  image is named `*.pixel.test.ts`, and CI runs those separately.
- **Tests on real pages.** Many image tests read real scanned pages. They are
  licensed, so they are not in the repository, and CI does not have them
  either: those tests skip. A change to image cleanup, orientation, splitting
  or OCR can pass CI and still break on real pages. Say in your pull request
  that you could not run them, and the owner runs them before merging. If you
  work on such an area, ask the owner for the pages it needs; you get them with
  rules for their use, and you point the tests at them with
  `NOTEGRUVA_FIXTURES=<folder>`. A test whose pages are missing skips.
- **Conventions.** TypeScript strict mode, no `any`, ESM. The project's
  conventions are in [`CLAUDE.md`](CLAUDE.md) and the files under
  [`.claude/skills/`](.claude/skills/). They are written for coding agents, but
  they are the same rules for people.

## License

Notegruva is under the [GNU Affero General Public License v3.0](LICENSE). By
opening a pull request you agree that your contribution is shared under the
same license.
