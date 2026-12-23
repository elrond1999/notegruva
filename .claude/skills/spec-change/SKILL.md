---
name: spec-change
description: The spec-driven flow for a change in what Notegruva does (a change folder under docs/changes with a proposal, a delta to use-cases.md and docs/spec/, and a task list, approved by the owner before any code). Load before writing code for a feature, a changed workflow, a new rule in the pipeline, a data model change or a new vendor, and when asked to propose, plan, build or archive a change.
---

# Spec change

The full rules are in `docs/changes/README.md`. Read it once per session. This
file is how an agent runs the flow.

## 1. Does this need a folder?

Ask: would a reader of `docs/use-cases.md` or `docs/spec/` be wrong after the
change is merged? Yes: make a folder. No (a bug fix toward what the documents
say, a refactor, tooling, styling): skip the flow and say in one line that you
did.

Styling is not always free: `use-cases.md` describes how some parts look. Before
you restyle something, grep both documents for it. On 2026-12-11 a new ring on the
home page's filter chips was built and committed before the check at PR time found
the sentence that described the old one.

When a bug report turns out to need a new rule, that is a change. Stop and
propose it.
The sure sign: the fix makes you edit a sentence in `docs/spec/`. "Fix it in
code" from the owner is no approval of a new rule. On 2026-12-23 a parser fix was
built and committed before the PR gate caught this. The way back: move the spec
edit into `delta.md`, restore the document, and ask for the yes.

"Just update the spec for now" (no code yet) still means a change folder, not
an edit to `docs/spec/`: the documents describe what is built. Write the
proposal and delta, and say in one line why the spec itself is untouched
(2026-12-16, pencil-marked copies).

## 2. Propose

1. Read the sections of `use-cases.md` and `docs/spec/` the change touches, and
   look in `docs/changes/` for an open folder on the same area, and in
   `docs/ideas/` for a parked one (move it back instead of starting over).
   A proposal another session is writing may be on a branch that is not
   pushed: `ls .claude/worktrees/*/docs/changes/` from the main checkout
   (or `ls ../*/docs/changes/` from a worktree) finds it. Read its proposal
   in full, not only the headings: on 2026-12-15 its *Existing sets* section
   said one set's archive files were right, and a count here had that set as
   wrong until the other session pointed it out. Read its delta, and
   where both touch one section, add a paragraph instead of editing a
   sentence the other delta changes (2026-12-15, `archive-page-order` beside
   `song-book-page-order`).
2. `cp -r docs/changes/_template docs/changes/<name>` and fill in `proposal.md`
   and `delta.md`. Leave `tasks.md` as it is for now.
3. In the delta, quote the real sentences that go away. Do not write the delta
   from memory of the documents. Then run
   `python3 .claude/skills/spec-change/check-delta.py docs/changes/<name>/delta.md`:
   it lists every "Was:" line the documents do not hold word for word. On
   2026-12-14 it caught two of about 40 quotes with a word dropped. Also grep
   both documents for the feature's UI words (button names, stage names) and
   its code names: the first draft of that delta missed the home page's sort
   order, the filter chips and a bulk button in the selection bar.
   Three things the two scripts do not say (2026-12-15). `check-delta.py`
   reads `docs/use-cases.md` and `docs/spec/*.md`, not the index
   `docs/spec.md`: a new section name for the index goes in as a prose entry
   under `## docs/spec.md`, with no "Was:" quote. `apply-delta.py` opens every
   `## ` heading as a file, so a delta in steps marks the step in the `###`
   title ("### Changed (step 1): ..."), never with a `## Step 1` heading. And
   an entry of a later step cannot quote text an earlier step adds, since the
   documents do not hold it yet: write it as "Added".
   The check reads only `docs/use-cases.md` and `docs/spec/*.md`. A delta
   entry for an older document (`docs/specs/`, `docs/plans/`) must not use
   "Was:": label its quotes "Old text:" and "New text:" and check them with
   `grep -c -F '<sentence>' <file>` (2026-12-15).
   Put each "Was:" and "Becomes:" text in `> ` quote lines, not inline after
   the label. `check-delta.py` finds an inline "Was: ..." too, but
   `apply-delta.py` only swaps quote blocks and lists everything else as
   MANUAL. An inline "Was:" that quotes only the first sentence of a bullet
   also hides what the rest of the bullet still says (2026-12-17,
   background-saves: folded by hand, two stale sentences fixed after).
4. Write no code. A spike to answer a question is fine: keep it out of the PR
   and put what it showed under *Decisions*. When the spike measures a rule on
   production data, take "before" and "after" from the same freshly read
   input. On 2026-12-15 a gain of 27 page pairs was written into a proposal as
   a rule's effect; it was stored hints that were out of date, and the rule
   moved none of them. A second run with another tool caught it.
5. The repo is public (dev-env skill): name a note set by its title and a batch
   by its date, never by a production id, in the proposal, the delta, the spec
   text and code comments. `docs/spec/` still holds set ids from before
   2026-12-05: do not copy that habit. Keep the ids in the session's notes. On
   2026-12-10 a proposal was committed with set and batch ids and the branch
   had to be squashed before its first push.
   Skill notes count too: on 2026-12-12 a `diagnose` note with a page id was
   pushed, and only a later commit removed it. Grep the diff for ids before
   the first push.
6. Stop and give the owner: a three-line summary, the open questions, and links
   to the two files. Wait for a yes. "Not now": move the folder to `docs/ideas/`,
   set `Status: parked`, and open a PR with only that.
   Open the summary with the problem in plain words and say that nothing is
   built yet. Numbers from a replay come after that, each with what it means
   (2026-12-15: the owner could not follow a status that opened with
   measurements and asked for it bit by bit).
   The owner may want to answer the open questions one by one. Then ask each
   as its own question (`AskUserQuestion`): what it means in plain words, the
   recommended choice first, and what each choice costs. Afterwards move the
   answers to *Decisions* (say where the owner went against the
   recommendation), write "None." under *Open questions*, and remove every
   "(See open question N.)" from the text. An answer that changes how the work
   ships (one PR or two) changes `tasks.md` and the delta's intro too.

## 3. Build

1. After the yes: set `Status: approved`, write `tasks.md`, then set
   `Status: building`.
   When the proposal has a PR of its own, push the approval to it (status,
   answers under *Decisions*, `None.` under *Open questions*) before the owner
   merges it: the **Change folders** CI check is red until then, and a build
   PR that archives a folder `main` still holds as `proposed` is red too. On
   2026-12-14 PR 55 was merged as `proposed`; the check would have flagged it.
   The owner often merges the proposal PR on its own once approved. Before
   building on its branch, run `gh pr view <n> --json state`: when it is
   `MERGED`, the build goes on a new branch from `origin/main` and a new PR
   (2026-12-14: PR 55 was merged while the build was underway, and the build
   went to PR 56 by cherry-picking onto main, no force-push).
2. Work task by task. Tick a task only after its proof ran (a test, or the
   validate skill for that area).
3. The delta is wrong or misses a case: fix `delta.md` first, then the code. If
   the fix changes what the owner approved, ask again.
4. A decision a reviewer would ask about goes under *Decisions* in the proposal
   and is kept as a review note (the `review-notes` skill).
5. A change that may only ship after something else gets a "Before the merge"
   section in `tasks.md`, and each item names the action and who does it
   ("the owner runs Analyse on the set X"), not only "after change Y ships".
   The PR hook refuses a PR while the folder is open, so an unticked item there
   holds back the PR itself: tell the owner the exact step that is left. On
   2026-12-15 the owner merged the other change and said to go on, but the
   gate also needed an Analyse on one set in production, which nobody had
   been asked to run.

## 4. Fold in and archive

In the same PR as the code:

1. Apply every entry of `delta.md` to `use-cases.md` and `docs/spec/`. Reword
   where needed so the document reads as one text, with no "new:" or dates that
   only made sense in the delta. First update the delta where the build ended
   up different, so the archived delta says what shipped. Then
   `python3 .claude/skills/spec-change/apply-delta.py docs/changes/<name>/delta.md`
   (dry run; `--write` to edit) swaps every quoted Was/Becomes pair and lists
   the prose entries as MANUAL to do by hand. Afterwards grep the documents for
   the old words (status names, column names): the delta misses some (on
   2026-12-14 `storage-and-database.md` still listed the dropped columns).
   Then `python3 .claude/skills/spec-change/check-delta.py --applied <delta.md>`
   lists every "Becomes" and "Added" line the documents do not hold, which
   catches a MANUAL entry that did not land.
2. Set `Status: done` and
   `git mv docs/changes/<name> docs/changes/archive/<YYYY-MM-DD>-<name>`.
   A folder that was never committed is untracked: `git mv` fails on it, and
   `git mv -k` skips it without a word (2026-12-14). Use plain `mv` then, and
   `ls` the archive path to check it landed.
3. Link the archived folder in the PR description.
4. Take every count in the PR body, the commit message and the review notes
   from the archived proposal, the ticked `tasks.md` or the replay output, with
   the file open. On 2026-12-10 a PR table written from memory had sheet and
   voice counts that no replay had given, and "three pieces" where the pages
   were of four; both were caught only by reading the proposal again.

## A proposal from an outside contributor

The hook and this skill only reach Claude sessions. Outside contributors get
`CONTRIBUTING.md` and the **Change folders** CI check
(`.github/scripts/check-change-folders.py`; run it locally with
`python3 .github/scripts/check-change-folders.py origin/main [<head ref>]`; it
reads commits, not the working tree, so commit first or it checks 0 folders).
Before asking the owner an old proposal's open questions, check them against
changes archived since its date: on 2026-12-18 a downloads question still asked
about "before set approval", which no longer existed, and had to be reframed.
Before those existed, a GitHub "Approve" plus a merge read as step 2.
On 2026-12-12 two proposal PRs from a fork were merged with `Status: proposed`,
open questions unanswered and `tasks.md` still the template. The contributor's
build PRs then answered the open questions themselves ("following owner
feedback", which was a GIF) and went straight to `Status: done`.

- Before the owner merges an outside proposal PR, check the folder in it: status
  `approved`, every open question moved to *Decisions* with the owner's answer.
  Point out what is missing; don't treat the GitHub review as the yes.
- Reviewing an outside build PR: compare its *Decisions* with the open questions
  in the proposal on `main` (`git show origin/main:docs/changes/<name>/proposal.md`),
  and name each answer the owner never gave. Also check it against changes
  archived since the proposal date, and the drizzle migration number against
  `origin/main` (two branches both took `0041`).
- An outside PR that touches `packages/core` or `packages/image`: run its
  pixel tests here with the private fixtures before the owner merges. CI has
  no fixtures, so every test on a real page is skipped there. On 2026-12-18
  PR 35 was green in CI and broke the bleed test on a real page: its faint
  path took 6 of 62 crisp scanner pages (fixed in PR 76). To see which pages a
  new path in `clean()` takes, loop over `~/notegruva-fixtures` with a short
  tsx script in `packages/core` that calls the path's gate (pixels stay local).
- When the owner wants to give a contributor real pages to test with:
  `pack-fixtures.sh <readme> <paths under ~/notegruva-fixtures>...` (beside this
  file) writes `~/notegruva-fixtures-for-contributor.zip`. Send only the
  folders the tests for their area read (grep the tests for `privateFixtures(`
  and `join(...Fixtures`), leave out covers that may show people, and put the
  rules in the README (only for testing Notegruva, never committed, never
  opened by an AI model). Unpack it and run the tests with
  `NOTEGRUVA_FIXTURES=<folder>` before handing it over: every test whose
  pages are missing must skip (the `hasFixtures` gate, common skill).
- Find them: `gh pr list --state all --json number,author,files` and filter out
  the owner's login.

## The check at PR time

`.claude/hooks/spec-change-gate.sh` stops `gh pr create` once when the branch
changes code with no change folder, leaves a folder open, or archives one
without touching the documents. It prints how to skip. Skip only when no folder
is needed (section 1), and say why in the PR body.

## Do not

- Start code on a `proposed` change.
- Edit `use-cases.md` or `docs/spec/` ahead of the code that makes them true.
- Read `docs/changes/archive/` to learn how the system works today.
