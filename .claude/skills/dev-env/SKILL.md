---
name: dev-env
description: Get the app actually running locally — worktree bootstrap, how .env.local is provisioned from Fly, how the SFTP gateway gets its env without Fly (`pnpm dev:sftp`), a throwaway database so a real run or a script never touches production (`pnpm dev:db`, `with-local-db.mts`), smoke-checking pages in Chrome, and what the misleading startup errors really mean. Read before running or debugging `pnpm dev`, `pnpm dev:sftp` or `pnpm dev:db`, and before every commit or `gh pr create`: it holds the commit and PR shape, including the screenshots every PR with a visible change must carry (`pr-shots.sh`).
---

# Dev environment

## Bootstrap a fresh worktree

A new Superset worktree has **no `node_modules`**. `pnpm install` at the repo root
takes seconds from the local store — do it before anything else, or `tsc`, `storybook`,
`playwright` and `next` are all simply missing.

Then build the workspace packages once: `pnpm -r --filter "./packages/*" build` (~1 min).
Until their `dist/` exists, web vitest dies before running a single test with
`Failed to resolve entry for package "@notegruva/telemetry"` (from the pg global setup
importing `instrumentation.ts`) and reports "No test files found". It is not your test.

A `dist/` that exists but is **older than its package's `src/`** fails differently: web tests die with `(0 , __vite_ssr_import_N__.<name>) is not a function` (seen 2026-11-09: `pagesNamedBy` from core, `toBrowserImage` from image, after `main` added them). Rebuild the packages (image before core) and rerun before blaming your change. `pnpm --filter "@notegruva/core..." build` builds core and every package it depends on, in order. Plain `pnpm --filter @notegruva/core build` builds core alone and fails in a worktree whose `vlm` dist is older than its src: `Module '"@notegruva/vlm"' has no exported member 'aiAllowed'` (2026-11-17).

A stale `dist/` can also fail **silently**. After you edit `packages/core/src`, web tests still run the old core until `pnpm --filter @notegruva/core build`: a changed rule looks like it has no effect and old expectations keep passing (seen 2026-11-10 with `matchExistingSet`). And code that catches its own errors hides the "is not a function" above: `checkForDuplicateSet` returned `"none"` in every test because a name was imported that `packages/core/src/pipeline/index.ts` did not re-export (`normalizeNames`). When a web test gets a quiet fallback value after a core change, rebuild core and check the export list first.

**The branch name is not the folder name.** Superset can rename a worktree's branch
mid-session (`hk/investigate-...` became `hk/director-score-parts-...` while the folder
kept the old name). Read `git branch --show-current` before checkout, commit or push;
never type the branch name from the path.

**The repo is public (since 2026-12-05, AGPL-3.0).** Every commit, branch, PR title, PR body, review note and comment can be read by anyone, and a pushed commit stays reachable even after a force-push. So never put in them: a real page image (fixtures live in `~/notegruva-fixtures`, see the common skill), a member's or sender's name or address, an org's private details, prices or deal terms, secrets, or production row ids. Counts, stage names and song titles are fine. Write "a set in prod" rather than its id, and keep prod evidence in the session, not the PR. The old history is in the private `hakonkrogh/notegruva-archive` (git remote `archive`), and its PR numbers (1 to 286) are not the new repo's.

**Before the first push of a branch, run `.claude/skills/dev-env/public-scan.sh`** (base `origin/main` by default). It reads every commit of the branch, not only the final diff, and lists binary files, local folder paths and email addresses the branch adds. On 2026-12-10 two compiled Python files (`__pycache__/*.pyc`) were found in unpushed commits this way, and each held the path of the folder it was built in; a later commit that deletes the file does not help, the first commit still has it. To take a file out of unpushed history, for one branch or a whole stack: `FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f --index-filter 'git rm -q --cached --ignore-unmatch <path>' -- <branch> [<upper branch>] ^origin/main`, then delete the `refs/original/*` backups and run the scan again. Never do this to a pushed branch without the owner's word (it needs a force-push). The scan cannot tell a production row id from a test id: read the diff for those, and `git log -S<id> origin/main..HEAD` says whether the branch adds an id or `main` already had it (a changed long line shows old ids as added).

**A stack of two branches** (seen 2026-12-10, PRs 12 and 13): rebase the lower one with `git rebase origin/main <lower>`, then the upper with `git rebase --onto <lower> <old sha of lower> <upper>`. Run the checks on the lower branch by itself too: the upper one passing does not prove it. Open the upper PR with `--base <lower>`. Review notes are kept per branch, so post the lower PR's with `review-notes post --branch <lower>` from any checkout. `gh pr create` ends its output with a hint about `gh event listen`, not with the link: read the link with `gh pr list --head <branch> --json url`. The repo allows no auto-merge: merge the lower PR by hand, then retarget the upper one to `main`.

**Since 2026-11-17 the user-level review gate skips this repo** (any repo under `~/code/private`): `gh pr create` opens with no marker and no forced reviews (PR 223). Run the reviews when the user asks. The rest of this paragraph and the next is how the gate works where it still applies.

**`gh pr create` is gated by a hook.** It blocks the whole Bash command until you have
run the `code-review` and `security-review` skills and marked the final HEAD reviewed. So
commit and push in one command, write the marker in its own command, and run `gh pr create`
in a third: a marker in the same command as `gh pr create` is checked too early, and any
commit chained in front of it never runs (seen 2026-11-05).
In auto mode the classifier refuses Claude writing that marker ("Auto-Mode Bypass",
2026-11-09): do not look for another way. Push, put the PR body in a file, give the
user the hook's exact marker command to run, and open the PR once they say done. The
hook matches the words of the PR command anywhere in a Bash command, even inside a
`python3` heredoc that only edits this file, so edit such text with the Edit tool.

**The gate reads the commit of the session's own checkout**, not of the branch in the PR command (`pr-review-gate.sh` takes the tool call's `cwd`, and a `cd` inside the command does not change that). So a PR for a branch that lives in another worktree (one a subagent made) stays blocked even with the right marker (2026-11-11, PR 173). After the reviews, mark the reviewed commit, run `git checkout --detach <that commit>` in the session's worktree (uncommitted files come along when the commit does not touch them), open the PR with `--head <branch>`, then check the session's branch out again. When an uncommitted file blocks the checkout (PR 174: main had changed the same skill file), put the files in a local holding commit first (`git add <files> && git commit -m wip`), and after switching back undo it with `git reset HEAD~1`; never push that commit. Do not mark the session's own HEAD instead: that commit was not reviewed.

**After a merge of `main`, re-run the tests of every package your change touches, not only the web ones.** A test that came in with the merge can use your case as its example. Seen 2026-11-12 (PR 186): the change made "Bass Line Reinforcement" a voice, and a core `analyze-stage.test.ts` test merged minutes before used that name as its page with no voice. Parser and web tests were re-run after the merge, core was not, and CI failed. `grep -rn -i "<your case>" packages apps --include="*.test.ts"` after the merge finds such tests.

**After a rebase or a merge of `main`, run `pnpm -r build` before the web tests.** The web tests read `@notegruva/core` and the other packages from their built `dist/`, so a change that came in under `packages/` is not there until the build. Seen 2026-11-11 (PR 175): four `ingest-grouping.db.test.ts` tests failed right after a rebase that brought in a core change, and passed after the build.

**A branch from before the spec was split conflicts in `docs/spec.md` on rebase** (PR 286, 2026-12-04: the file became an index and its text moved to `docs/spec/<area>.md`). Keep main's `docs/spec.md` (the index) as it is, and make your edit again in the area file: the index names the file for each section, or `grep -rn "<a sentence near your edit>" docs/spec/`. `git diff <old-base> <your-commit> -- docs/spec.md` shows the edit to carry over. A new section or subsection also gets a line in the index.

**A rebase with no conflicts can still break your change, and the tests may not show it.** List the files both sides changed (`comm -12 <(git diff --name-only <old-base> HEAD | sort) <(git diff --name-only <old-base> origin/main | sort)`) and read main's commits on them for rules your code copies. Seen 2026-11-17: main made `footerFingerprints` read a dashed catalog number anywhere on the page, while the branch's SQL loaded only footer lines for it. Every test passed until one with that number was added. When SQL filters rows for a parser rule, export the rule's shape from the parser and test that the two agree (`DASHED_CATALOG_SHAPE`).

**`pnpm -r build` with the real `.env.local` does not touch production.** `next build` does not call `register()` in `instrumentation.ts`, so `syncSchema` and the worker loops never run. Checked 2026-11-17: the build log has no `[metrics] db sink installed` line.

**The session's branch may already be merged.** A session can keep sitting on a
branch whose PR merged earlier (`hk/email-noteset-status`, PR 87, on 2026-10-26).
Before committing new work for a PR, run `gh pr list --head $(git branch --show-current) --state all`
and `git merge-base --is-ancestor HEAD origin/main`; if the branch is merged, commit,
then `git checkout -b <new-branch> && git rebase origin/main`, and open the PR from
the new branch. Two side effects seen that day: `rebase.updateRefs=true` is set in
this repo's config, so the rebase also moves the *old* branch's local pointer onto
the new commit (reset it with `git branch -f <old> origin/<old>`); and an untracked
file that upstream has since added (`docs/ideas/multi-piece-split.md`) blocks the
checkout, so move it aside (compare with `git show origin/main:<path>` first).

**Splitting a session's work into several commits: look at the index first.** `git commit`
takes everything that is staged, also what an earlier `git rm` or `git add` staged, so a
removed file can land in the wrong commit (seen 2026-12-10). Run `git diff --cached --stat`
before the first commit, or start with `git reset -q` and `git add` only that commit's
paths (`git add -A <path>` for a removed file). Wrong split and nothing pushed: `git reset
--soft <base>`, `git reset -q`, add per commit, and reuse each message with `git commit -C <old sha>`.

**Leaving one layer out of a stack** (2026-12-22: PR 86 skipped, 87 stood on it). The layers below merge as
they are. For the one above:

- `git rebase --onto <layer below the skipped one> <skipped layer> <upper>`. See the conflicts first, with
  nothing touched: `git merge-tree --write-tree --name-only --merge-base <skipped> <below> <upper>`.
  `git checkout --conflict=diff3 -- <file>` shows what the upper layer itself changed.
- Files only the skipped layer has come back as "deleted by us": remove them. Then search the code, skills, both
  documents and the upper layer's change folder for the skipped feature. Its delta, decisions and tasks can
  name it, and so can the PR text and the screenshots. `check-delta.py --applied` proves the rest still fits.
- Run the tests on this version: the upper layer never ran without the skipped one before.
- When the lower layers are on `main`, rebase once more, onto `origin/main`. It is a pushed branch, so the
  force-push needs the owner's OK. Write down what the skipped layer needs if it comes back.
- Point the PR at `main` (`gh pr edit <n> --base main`) before the push, not after. A push while the PR conflicts
  with its old base starts no checks, and a new base starts none either. The PR then says `CLEAN` with no check
  run at all, so look at `gh pr checks <n>` before merging. The next push starts them.

Before merging PRs whose checks ran on an older `main`, test them together: `git switch --detach origin/main`,
`git merge --no-edit origin/<top branch>`, build, type check, tests. Then switch back; nothing is pushed.

**"Merged" on GitHub does not mean "on `main`" for a stacked PR.** PR 13 was based on PR 12's
branch and was merged into that branch five minutes after PR 12 went to `main` (2026-12-10), so
GitHub said merged while none of its code was on `main`. After merging the lower PR, run
`gh pr edit <n> --base main` on the next one before merging it. Before you say a change is merged
or deploy it, check: `git fetch`, then `git merge-base --is-ancestor $(gh pr view <n> --json
mergeCommit --jq .mergeCommit.oid) origin/main`. To repair it, open a new PR to `main` from the
branch that received the merge.

**Fetch `origin/main` again before you build a fix, not only before the PR.** Parallel sessions often chase the same bug: on 2026-11-09 a session spent an hour on the worker OOM page while another session's fix for the same cause (#156) merged in the middle, and the branch had to be rebuilt on top of it. After the first diagnosis, run `git fetch -q origin && git log --oneline HEAD..origin/main` and read any commit that touches the same files.

**The local `main` ref is stale — diff against `origin/main`.** Worktrees share
the repo's refs, and nothing updates local `main` when work merges upstream; it
sat 47 commits behind `origin/main` in this checkout. So `git log main..HEAD`
and `git diff main` silently answer about the wrong base — they can even list
*main's* own commits as if they were yours. Use `origin/main`:

```sh
git fetch origin                                       # ALWAYS first — see below
git rev-list --left-right --count origin/main...HEAD   # behind / ahead
git log --oneline origin/main..HEAD                    # your commits only
```

**`origin/main` is only as fresh as your last fetch** — a second, sharper trap.
After a PR merges, `git checkout -b fix origin/main` without fetching branches
off *pre-merge* code: work you just landed is simply absent from the tree and
the "fix" is written against the old base. Nothing errors. Fetch first, then
confirm with `git log --oneline -1 origin/main` — the merge commit you expect
should be there.

**Before touching an open PR again — push OR edit — check it is still open.**
This one rule covers two failures that both happened here, in the same session,
the second *after* the first was written down:

- A push that races the merge leaves the commit behind on the branch while the
  PR merges without it. The merge still reports success, so nothing looks wrong
  until the work is missing from `main`.
- `gh pr edit` will happily rewrite the title and body of an **already-merged**
  PR, with no warning. The result is merged history describing work it does not
  contain.

```sh
gh pr view <n> --json state,mergedAt          # MERGED? then stop
git merge-base --is-ancestor <sha> origin/main && echo landed || echo LEFT BEHIND
```

Run the check as its own command and read it before the push. `gh pr view` exits 0 for a
merged PR, so `gh pr view … && git commit … && git push` prints `MERGED` and pushes anyway
(2026-11-12, PR 187: a skill note was pushed to the merged branch). To chain it, test the
value: `[ "$(gh pr view <n> --json state -q .state)" = OPEN ] && git push`.

Commits stranded this way are not lost — cherry-pick them onto a fresh branch
off `origin/main` and open a new PR.

**Shape of a commit and a PR here** (read two from `git log` and `gh pr list --state merged` if unsure):

- Review notes (`review-notes` skill) are stored per branch name: rename a branch (`git branch -m`) before adding notes, or add them again on the new name and drop the old ones with `--branch <old>` (seen 2026-12-02, PR 267).
- Commit subject `type(scope): what changed`, scope is the feature area (`ingest`, `settings`, `notesett`, `skills`). The body says why, names the new tables or columns and the migration, and ends with the docs and skills it touched. One commit per PR is fine.
- PR body: `## Summary` (what the user gets, a table when there are states or stages), `## How it works` or `## What changed` (files, schema, behavior changes called out in bold), `## Testing` (counts for unit, DB and other tests, plus an explicit "Not tested" line), then any open question for the reviewer. Ends with the Claude Code attribution line.
- **A PR with a significant visual change gets screenshots.** Visual means anything a person sees: app UI, an outbound email, the marketing site, a status line or a badge. Significant means a new or restyled component, a new state, a layout or a move; a word, a spacing or one colour needs none. They are a human hint, so the user can tell at a glance what the PR was about when they come back to it, not proof that the design is right. Missed on PR 131 (2026-11-02) and PR 151 (2026-11-09) because this skill was not read at PR time, so `.claude/hooks/pr-screenshots-gate.sh` now blocks `gh pr create` when the branch changes UI files (`.tsx`, `.css`, `.astro`, `.html` under `apps/web` or `apps/marketing`, not tests or stories) and the command has no `## Screenshots`; for a small change, touch the skip marker its message names, in its own command. If a state cannot be shot (needs the real app with data), say so in `## Testing` and shoot what can be (a Storybook story of the leaf). They go in a `## Screenshots` section after `## Summary`, as few as cover the change: one is fine when one shows it. Add a before and after pair only when the change is easiest to see side by side (a replaced component, a restyle). Crop to the part that changed (a Storybook story or `shot.mjs` with a small `--width`/`--height`, see the preview-ui skill), not the whole page. A screenshot the user pasted in chat is a good "before". Upload with `.claude/skills/dev-env/pr-shots.sh <branch> <png>...`: it pushes the files to the `pr-screenshots` branch (never merged, keeps PNGs out of `main`) and prints the `![…](…?raw=true)` lines to paste. For a before and after pair use a table with `<img src="…?raw=true" width="360">` in each cell (PR 151). The "before" is the base's code: write the changed files from the base commit over the working tree (`git show <base>:<path> > <path>`), shoot, then `git checkout -- <path>`; a running Storybook picks the swap up in a few seconds. Not always: on 2026-12-04 (PR 280) a shot 5 seconds after the swap still showed the new code, so the before and after came out the same. Safer: swap the file first, then start Storybook, and run `cmp before.png after.png` (it must say they differ) and open both before uploading. To crop a shot to the part that changed, show the PNG in a small HTML page (an `overflow: hidden` box with the `<img>` pulled up by a negative `margin-top`) and screenshot it with Playwright at that box's size, from `apps/web`. A script file outside `apps/web` cannot import `playwright`; run it inline from `apps/web` instead: `node --input-type=module -e "import { chromium } from 'playwright'; …"` with `deviceScaleFactor: 2` and `file://` paths (worked 2026-11-17). `sips --cropToHeightWidth` with `--cropOffset` left the image uncropped (2026-11-09), and `shot-html.mjs` always shoots at least 800 px tall. To test the gate itself, put the test in a script file: a command whose text contains `gh pr create` trips the user-level review gate first.
- Before `gh pr create`: the review gate is off for this repo since 2026-11-17 (PR 271 opened on 2026-12-04 with no marker and no block), so the rest of this bullet about the marker applies only if the gate comes back. Before that, a PreToolUse hook blocked `gh pr create` until the `code-review` and `security-review` skills had run and the final HEAD was marked reviewed (the hook's message gives the marker command). Fixes from the reviews change HEAD, so commit and push them first, then mark. Write the marker in its own command: the hook checks before a command runs, so a marker and `gh pr create` chained in one command is still blocked (seen 2026-11-06). Then web vitest, web tsc (clean since 2026-11-10, CI runs it too), `pnpm -r build`. A full web vitest run is clean (74 files, 2026-11-10); "Worker exited unexpectedly" now means a real problem, see the note on leftover timers below. To run one web test file, pass a name filter, not the path: `npx vitest run --project unit voice-validation-summary` from `apps/web`. A path with `[id]` in it finds no files (vitest reads the brackets as a pattern, seen 2026-12-12). There is no ESLint config in the repo (`npx eslint` fails with "couldn't find an eslint.config"), so there is no lint step; tsc is the static check.
- **The spec-change gate can miss in a worktree session, so ask its question yourself.** On 2026-12-09 `gh pr create` opened a PR from a worktree with no block, though the branch added an `.mts` under `apps/web/scripts` and had no change folder. Run by hand with the worktree as `cwd` the hook does block, so the live call most likely got another `cwd` (not confirmed). Before `gh pr create`, check from the worktree root: `printf '{"tool_input":{"command":"gh pr create"},"cwd":"%s"}' "$PWD" | .claude/hooks/spec-change-gate.sh`. If it prints "Blocked", answer its question, and say in the PR body why there is no change folder when none is needed.
- **`main` moved and the branch conflicts: rebase, do not merge `main` in** (the owner's rule, 2026-11-13). Before the first push, `git fetch origin && git merge-tree --write-tree --name-only HEAD origin/main` says whether it conflicts without touching anything (exit 1 and a list of files). If it does: note the HEAD sha, `git rebase origin/main`, resolve, `GIT_EDITOR=true git rebase --continue`, and run the tests and checks again, since main's new code and check scripts may still describe the behaviour your branch changed (PR 198's `title-edge-check.mjs` expected the auto-advance this branch removed). In a rebase "HEAD" in a conflict marker is main's side. For a long one-line paragraph in `docs/*.md`, take main's side and re-apply your own edits to it as exact string replacements. An unpushed branch needs no force-push; a pushed one does, see below.
- Write the PR body to its file in its own step (the Write tool, or a command with no `gh pr create` in it), then run `gh pr create --body-file <file>`. A hook that blocks `gh pr create` blocks the whole command, so a heredoc that writes the body in the same command never runs, and the retry fails with "no such file" (seen 2026-11-11, PR 183).
- A worktree that merged a feature branch which then reached `main` through its own PR has a criss-cross history with `main`. The app's base-branch sync tool refuses that; `git merge --no-edit origin/main` in the worktree does it (it merged clean in Oct 2026). GitHub then shows the PR as conflicting until it recomputes; trust `gh pr view <n> --json mergeable` over the app's PR bar, which can lag.

**Picking up a PR that GitHub says is conflicting** (done for PR 89, Oct 2026):

- Resolve it in its own worktree, `git worktree add .claude/worktrees/<name> <branch>`, so the main checkout's uncommitted work stays untouched. The local branch ref can be stale (it sat 3 commits behind the remote): `git reset --hard origin/<branch>` before `git merge origin/main`, or the merge is against the wrong tip.
- A "clean" auto-merge can still be broken. Git merged `batch-notify.ts` without a marker where one side had added fields to a row type and the other a row without them; only `tsc` caught it. Typecheck and run the suites after resolving, even when every hunk looked trivial.
- When both branches implemented the same idea (two fuzzy surname matchers), keep the one whose tests are stricter and carry the other side's test cases over, so both sets of expectations hold.
- The app's sync tool takes `.claude/skills` changes from `main` only after the user confirms the origin (Help → Troubleshooting → Review Pinned Git Origins). Even then it refuses when **both** sides changed the same skill file: commit that file back to its merge-base version (`git show $(git merge-base HEAD origin/main):<path> > <path>`), sync, then re-add your lines on top of main's version (done twice for PR 108, 2026-10-28). Save your lines first as a patch, `git diff $(git merge-base HEAD origin/main) HEAD -- <path> > <scratch>.patch`, and re-add them after the sync with `git apply <scratch>.patch`; it applied clean on main's newer copy for PR 135 (2026-11-02). Don't bypass it with plain `git merge` without the user's OK.
- **"Rebase on main" for a pushed PR needs a force-push, and auto mode may block it** ("Git Destructive", even with `--force-with-lease`; PR 110, 2026-10-28: one attempt passed, a retry was blocked, and it passed once the user said "force push it"). Keep a backup ref, use `--force-with-lease=<branch>:<old sha>`, and if it is blocked, ask the user. `-q` hides a successful push and `gh pr view` lags, so check `git rev-parse origin/<branch>` after a fetch before retrying. `git checkout -B <branch> origin/main` also re-points the branch's upstream at `origin/main`; reset it with `git branch --set-upstream-to=origin/<branch>`.
- `main` can move while you resolve (PR 91 landed mid-way). After pushing, do not wait for GitHub to recompute: `git fetch origin && git merge-base --is-ancestor origin/main origin/<branch>` says whether a second round is needed. Only when that holds is a lingering "CONFLICTING" just lag.

Typecheck one app without a full build:
`cd apps/web && ./node_modules/.bin/tsc --noEmit -p tsconfig.json`.
It reports pre-existing `Cannot find module '@notegruva/*'` errors until
`pnpm -r build` has emitted the workspace packages' `.d.ts` — grep the output for the
files you touched rather than expecting a clean run. The same staleness shows up
as *wrong* types, not missing ones, after merging `origin/main`: a merged change to a
core type (`AnalyzePageResult` gained fields on 2026-10-26) makes `apps/web` files
from `main` fail with "Property … does not exist" until the packages are rebuilt.
`pnpm --filter "@notegruva/core..." build` (~30 s) refreshes them. With fresh packages the
type check is clean on `main` (since 2026-11-10), and CI runs it on every web change:
`pnpm exec turbo run typecheck --filter=@notegruva/web` builds the packages first.

**Local web vitest: the Postgres global setup works again** (2026-11-02; it died on
`type "external_ingest_status" does not exist` from 2026-10-28). If it comes back, run
without it through a throwaway config in `apps/web` (delete it after):
`import base from "./vitest.config"; export default { ...base, test: { ...base.test, globalSetup: [] } }`
then `npx vitest run --config <that file>`.

**`src/lib/external/sync-queue.db.test.ts` no longer crashes its worker** (fixed 2026-11-10).
The cause was a timer that outlived its test: the queue's idle-exit timer fired after the
test had restored the real `process.kill`, and sent SIGTERM to the vitest worker ("Worker
exited unexpectedly", 2 tests never reported). The test now calls `stopSyncQueueTimers()`
in its cleanup. Any new test that kicks a queue or starts a timer in app code must cancel it
the same way. To find which file a crash belongs to (the text output does not say), run
`npx vitest run --reporter=json --outputFile=<path>` and look for `testResults` whose
status or assertions are not `passed`.

## How `.env.local` gets filled

`pnpm dev` runs `pnpm env:pull --dev` first (`scripts/env-pull.sh`). Fly has no
`vercel env pull`, so the script SSHes into a running machine and reads `printenv`.

- `--dev` = refresh managed vars from Fly on **every** dev start, but never block dev when Fly is unreachable (it warns and names what's still missing).
- A managed var you override locally is protected by marking the line `# keep` — it is never refreshed, not even under `--force`.
- Two vars are **local-only** and never pulled, so a Fly-less start still boots: `NEXT_PUBLIC_WORKOS_REDIRECT_URI` (localhost callback) and `WORKOS_COOKIE_PASSWORD` (a fixed non-secret dev default — it is only the local encryption key for the session cookie, never checked against WorkOS).
- Everything else (`DATABASE_URL`, `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, S3/model keys) has no local substitute. **Without Fly access the app starts and then 500s.**

**Fly auth is the user's to give.** Check with `fly auth whoami`. An agent shell often
has no token even when the user's own terminal does — you cannot log in for them. Ask
them to run `! fly auth login` in the session, then re-run `pnpm env:pull`.

**"Failed to read the environment over SSH" with auth fine** (seen 2026-10-25): run
`fly ssh console --app notegruva -C hostname` to see the real error. `tunnel
unavailable: Error contacting Fly.io API when probing "personal": timed out` is a
stale local WireGuard agent, not the app: `fly agent restart`, wait a few seconds,
re-run `pnpm env:pull`. Don't fall back to reading `printenv` over SSH by hand; the
script is the sanctioned path. A checkout older than Oct 2026 has an `env-pull.sh`
that rejects `--dev` ("Unknown option"); plain `pnpm env:pull` works on every version.

## Startup errors and what they actually mean

Auth is enforced everywhere including local dev — there is no escape hatch — so most
"broken app" symptoms are really a missing env var.

| Error | Real cause |
|---|---|
| `You must provide a valid cookie password that is at least 32 characters` | `WORKOS_COOKIE_PASSWORD` absent. Fixed by the dev default above; if you see it, `env-pull.sh` never ran (or is an old checkout). |
| `WorkOS requires either an API key or a clientId` | `WORKOS_API_KEY` / `WORKOS_CLIENT_ID` missing → the Fly pull soft-failed. Not a code bug. |
| `You must provide a redirect URI in the AuthKit middleware or in the environment variables` | `NEXT_PUBLIC_WORKOS_REDIRECT_URI` missing: the worktree has no `.env.local`, or one copied from the main checkout (that copy can lack every WorkOS var, seen 2026-12-16). The throwaway-database launch entry runs `run dev`, which skips `env:pull`, so in a fresh worktree run `pnpm env:pull --dev` once before `preview_start`. The `DATABASE_URL` in the launch entry still beats the pulled one; check the boot log says local Postgres. |
| `You are calling 'withAuth' on a route that isn't covered by the AuthKit middleware` | **Cascade, not a routing bug.** `apps/web/src/proxy.ts` (Next 16's renamed `middleware.ts`) threw while initialising AuthKit, so the request reached the layout ungated. Fix the env error printed just above it and this disappears. |
| Members widget on `/innstillinger?fane=medlemmer` stuck on a grey skeleton, dev overlay `Failed to fetch` | `localhost:3000` is not an allowed CORS origin in the WorkOS dashboard (see `workos-docs/widgets.md`). The rest of the page is fine. |
| `Unable to acquire lock at apps/web/.next/dev/lock` | The user's own `pnpm dev` is already running on :3000. Don't kill it — validate against it (`curl -s localhost:3000/`); Next reloads `.env.local` on change, so an env fix shows up there immediately. |

## CI

| workflow | trigger | does |
|---|---|---|
| `ci.yml` | PRs that touch `apps/**` or `packages/**` (not marketing, email-worker or `*.md`) or root build config | one job on `ubuntu-24.04`: the fast tests (every test file without `.pixel.` in its name) with `turbo run test --affected` (changed packages plus their dependents; every package when `ci.yml` itself changes), then the web type check. No OCR tools: it fails when a fast test uses one |
| `ci-pixel.yml` | PRs that touch a path in its `paths` list (image and OCR code, the web page flow, the lockfile, any `*.pixel.*` file); by hand with `gh workflow run ci-pixel.yml --ref <branch>`; a push to `main` that changes the lockfile only saves the caches | 2 jobs on `ubuntu-24.04` (pinned, see below): installs the prod OCR native deps (tesseract 5.5.x from the PPA, poppler) and runs `turbo run test:pixel` (the `*.pixel.test.ts` files in core, ocr and web) |
| `fly-deploy.yml` | push to `main` (queued, never cancelled), unless every changed file is docs, `.claude`, Markdown, another workflow, or an app with its own deploy (marketing, email-worker, sftp-gateway, omr); by hand with `gh workflow run fly-deploy.yml` | machine-count guard, one image build, `flyctl deploy` of `web` (blue-green), then of `worker,sync` (in place), database check, guard again, sweep |
| `pages-deploy.yml` | push to `main`, path `apps/marketing/**` | `pnpm deploy:www` |
| `worker-deploy.yml` | push to `main`, path `apps/email-worker/**`; PRs check-only | `pnpm deploy:email`; on PRs typecheck + `wrangler deploy --dry-run` |
| `ci-omr.yml` | PRs that touch `apps/omr/**` | the OMR service's Python tests (`python3 -m unittest test_bar_facts test_service`); they need no homr. Nothing deploys the service: `pnpm deploy:omr` by hand |

**`ci.yml` never runs `next build`, so a green PR can still break the deploy.**
Only `fly-deploy.yml` builds (the `Dockerfile`'s `RUN pnpm build`), after the
merge. Errors that only the bundler sees (e.g. "Module not found" for a
`./x.js` import of a `.ts` file, 2026-11-02) pass tests and `tsc` and first
fail on main. Reproduce a failed deploy with `pnpm build` from the repo root,
and run it before merging a PR that adds imports in `apps/web`. Read the
deploy log with `gh run view <run-id> --log-failed | grep -B2 -A8 'Module not found\|error'`.

**A deploy failing with "Your organization has reached its machine limit" is
leftover machines, not the code.** When Fly has no capacity in `arn` to update a
machine in place, `flyctl deploy` launches a replacement first and destroys the
old one after. A deploy that dies halfway (cancelled by `cancel-in-progress`, or
"context canceled" / 408 timeouts) keeps both. From 2026-10-29 to 10-30 this
grew the app from ~12 to 100 machines (64 worker, 24 sync, 12 web, almost all
stopped) and every deploy after failed. Intended: 8 worker, 1 sync, 1-2 web.
None have volumes, so extra stopped ones are safe to destroy (ask first: prod;
auto mode blocks a bulk `fly machine destroy`, so hand the user a script with
the explicit IDs). Since then `fly-deploy.yml` never cancels a running deploy
and runs `.github/scripts/fly-machine-count.sh notegruva 20` before and after
`flyctl deploy`, so a pile-up fails the first run with the per-group counts.
Count them:

```sh
fly machines list -a notegruva --json | jq -r 'group_by(.config.metadata.fly_process_group) | .[] | "\(.[0].config.metadata.fly_process_group): \(length) (\([.[].state]|group_by(.)|map("\(.[0])=\(length)")|join(",")))"'
fly releases -a notegruva | head
gh run list --workflow fly-deploy.yml --limit 10 --json databaseId,createdAt,conclusion --jq '.[] | "\(.databaseId) \(.createdAt) \(.conclusion)"'
```

**A green CI does not mean it deployed.** CI runs `tsc` and vitest, which accept a relative `./x.js` import of a `.ts` file; only `next build` in the Fly Deploy job rejects it. The merge of PR 161 (2026-11-09, `./headroom.js` in `lib/metrics/machine.ts`) passed CI and failed every deploy after it, found the next day only because a local `pnpm -r build` failed. Before telling the user a merged fix is live or asking them to re-run a set, read the last `fly-deploy.yml` run with the command above (`gh run view <id> --log-failed` for the reason), and run `pnpm -r build` before every PR.

**A package with no `test` script contributes nothing to CI, silently.** `turbo
run test` still lists it in the task graph, but with the command
`<NONEXISTENT>` — nothing runs and nothing fails. Today that is
`@notegruva/cli`, `@notegruva/marketing`, and `@notegruva/email-worker`. Check
before assuming a package is covered:

```sh
pnpm exec turbo run test --dry=json | grep -A1 '"package"'
```

So a new package needs either a `test` script or its own workflow check —
`worker-deploy.yml`'s PR job exists for exactly this reason.

**What will `ci.yml` test for this branch?** Same selection CI makes:

```sh
TURBO_SCM_BASE=origin/main pnpm exec turbo run test --affected --dry=json \
  | jq -r '[.tasks[] | select(.task == "test" and .command != "<NONEXISTENT>") | .package] | join(" ")'
```

Turbo 2.9 gotchas behind the workflow: a change to a root file outside any
package (`docs/`, `.github/`) affects **no** package, which is why the workflow
runs everything when `ci.yml` itself changes; `tsconfig.base.json` affects
**every** package (it is in `turbo.json` `globalDependencies`). `main` has no
branch protection (the GitHub plan does not offer it on a private repo), so a
path-skipped workflow never blocks a merge. Lint a workflow change with
`actionlint .github/workflows/<file>.yml` (`brew install actionlint`) before
pushing.

**Every PR failing within ~30 s, in "Install OCR system deps", is the runner
image, not the code.** On 2026-10-26 `ubuntu-latest` moved from 24.04 (noble)
to 26.04 (resolute) overnight; `ppa:alex-p/tesseract-ocr5` had no resolute
build (404 on its Release file), so `apt-get update` exited 100 before a test
ran. Branches that passed the day before failed the same way. `ci-pixel.yml` (then part of `ci.yml`) now pins
`runs-on: ubuntu-24.04`, the release the prod image (`Dockerfile`, playwright
`-noble`) runs. Tell the two apart fast:

```sh
gh run list --workflow ci.yml --limit 8 --json headBranch,conclusion,createdAt --jq '.[] | "\(.createdAt) \(.headBranch) \(.conclusion)"'
gh run view <run-id> --log-failed | tail -40
curl -s https://ppa.launchpadcontent.net/alex-p/tesseract-ocr5/ubuntu/dists/ | grep -oE 'href="[a-z]+/"'
```

The last line lists the releases the PPA builds for; the pin can move up once
the newer one appears there (and the Dockerfile base moves with it).

### CI credentials

Three repo secrets, all set (`gh secret list`): `FLY_API_TOKEN`,
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`. Both Cloudflare workflows
(Pages and Worker) share the one token.

**`CLOUDFLARE_API_TOKEN` is the Cloudflare token named "Github CI"** — the one
whose permissions are exactly `Account.Cloudflare Pages`. Two same-looking
tokens in that account belong to *other* projects and must not be edited:
`Github CI - støttemedlem` (scoped to 1 zone — the `støttemedlem.no` zone) and
`Github CI voices` (R2/KV). Deploying a Worker additionally needs
`Account → Workers Scripts → Edit`; a `10000` authentication error in
`worker-deploy.yml` means that is missing.

This mapping is inference, not proof — a token's value can't be read back. It
was established by matching the token's permission set to what
`pages-deploy.yml`'s header documents, and its **Last used** (2026-08-27) to the
only marketing merge to `main` that day (`00a9540`, PR #56). Re-identify the
same way if in doubt: compare a token's *Last used* against `git log` for the
paths its workflow filters on.
## "Logg inn" sends me to app.notegruva.no

`pnpm dev` starts two sites: the app on `:3000` and the marketing landing page on
`:3001`. The landing page's "Logg inn" button links to `${PUBLIC_APP_URL}/login`, which
Astro inlines and defaults to production. `apps/marketing/.env.development` (committed,
loaded by `astro dev` only) sets it to `http://localhost:3000`, so the local landing
page signs in to the local app. If the button still leaves the machine, the marketing
dev server predates that file: restart it. The app itself is fine: `curl -D - localhost:3000/login`
shows a WorkOS authorize URL with `redirect_uri=http://localhost:3000/callback`, and the
production WorkOS environment has that localhost callback registered, so prod
credentials pulled from Fly log in locally.

## There is no staging environment (as of 2026-10-16)

Fly has exactly one app, `notegruva` (plus `notegruva-sftp` and `notegruva-omr` once created), and every
secret on it is production. Nothing in the repo, the docs, or the Neon host names
describes a staging stack, and there is no WorkOS staging key stored anywhere an
agent can reach. "Pull the staging vars" therefore cannot be answered by
`env-pull.sh`; it would mean building a staging profile (a WorkOS Staging
environment, a Neon branch, a blob prefix) and the user supplying its keys. Local
dev runs against production credentials and production data; the WorkOS production
environment has `http://localhost:3000/callback` registered, which is why that works.

One consequence: **flows that create WorkOS objects can't be tried locally without
touching production.** The demo signup (`startDemo`, docs/spec.md *Demo orgs*) needs
a signed-in user with no org, and clicking it creates a real org in production
WorkOS and mails `hei@`. Until a staging WorkOS exists, validate it in parts: the
screens in Storybook (`demo-offer--*`, `demo-notice--*`, `plan-gate--*`), the counter in
`ingest-queue.db.test.ts`, the mail in `demo-signup-notify.test.ts`. Run it live only
with the user's go-ahead, and delete the test org in the WorkOS dashboard afterwards.

## Starting the SFTP gateway

`pnpm dev:sftp` (repo root) runs `apps/sftp-gateway/scripts/dev-env.sh` and then the
gateway on `:2222`. The script is Fly-free by design: it writes
`apps/sftp-gateway/.env.local` with a generated RSA host key, `INGEST_TOKEN=dev` and
`APP_URL=http://localhost:3000`, and never touches a value already in the file. The
production host key and token are deliberately not pulled (printers pin the prod key;
the prod token is useless against localhost).

The app side is covered by `pnpm dev`: `env-pull.sh`'s `LOCAL_DEFAULTS` write
`SFTP_INGEST_TOKEN=dev` and `SFTP_BATCH_QUIET_SECONDS=20` (300 in prod) into
`apps/web/.env.local`. The two tokens must match or every gateway call gets a 401;
`dev-env.sh` prints a warning when they differ. The gateway proves it loaded its env
by logging `[sftp-gateway] listening { port: 2222 }`; a login attempt with no app on
`:3000` is refused with `ECONNREFUSED` in the gateway log, which is the expected
answer, not a bug. Driving it like a printer → `.claude/skills/validate-sftp-ingest/SKILL.md`.

## Running the production server file (`server.ts`) without touching production

**As a `web` machine: `.claude/skills/dev-env/local-web.sh [--slow] ['<command, uses $BASE>']`** (2026-12-22).
It starts its own throwaway Postgres, boots `server.ts` with made-up WorkOS values, prints when
`/api/health/ready` says yes and how fast the first requests are, runs the command, and stops everything. It
aborts unless the boot log says local Postgres. Signed out, so pages answer 307. To see the login cookies in
that 307, send `sec-fetch-dest: document` and `accept: text/html`; without them WorkOS sets none.

**After an edit of `server.ts`, run `.claude/skills/dev-env/check-server-types.sh`.** `tsc --noEmit` and CI
leave that file out. On 2026-12-22 it reports one old error (`startMachineLifetime(process.env, …)`, TS2559),
harmless at run time.

By hand, for another role:

To prove how a machine starts and stops (2026-11-24, the max-lifetime stop). Next loads
`.env.local` in production mode too, and that file holds the production database, so a
boot would run the schema sync and the sync queue there. After `next build`, from `apps/web`:
move `.env.local` away (and put it back, also on failure), then
`DATABASE_URL= METRICS_SINK=none NODE_ENV=production PORT=48123 FLY_PROCESS_GROUP=sync npx tsx server.ts`.
A process that does not stop itself must be stopped by its port
(`kill $(lsof -ti tcp:48123)`): killing `npx` leaves the server running. Start it in the
background, or the command hangs until its timeout.

## Deploying the web app by hand (when CI cannot run)

To do what `fly-deploy.yml` does
locally: `git worktree add --detach <scratchpad>/deploy origin/main`, then from there
`.github/scripts/fly-machine-count.sh notegruva 20` and the three `flyctl deploy` commands of its *Deploy*
step (build with `--build-only --push --image-label`, `web` with `--strategy bluegreen`, `worker,sync` with
`--max-concurrent 1`). A plain `flyctl deploy` replaces both web machines at once, and the app is gone for
about 20 s. `web` machines get new ids on every deploy.
After it: `curl -fsS https://app.notegruva.no/api/health/db`, the machine count again (exit 0 is no proof:
on 2026-11-24 two deploys that ended OK took it from 11 to 15 to 25, all extras stopped: one machine
that fails to be replaced cancels the updates in flight, up to 8, and the retries leave replacements
behind. Count per group, 1 sync, 2 web, 8 worker. Ask, then destroy by id without `--force`; the owner
said yes to that. `--max-concurrent 1` is meant to stop this; the first two deploys with it, v230 and v231, kept 11), and
the "Resume unfinished work" POST to `/api/ingest/sweep` (needs the app's
`SFTP_INGEST_TOKEN`; skip it and the gateway's minute sweep does the same). Remove the
worktree after.

**Watch a deploy as a visitor would**: `.claude/skills/dev-env/watch-deploy.sh [run id ...]`, started in the
background right after the merge. It asks production for `/api/health` once a second until each run ends,
then prints the result, the failed and slow requests, and the machines per group. `web` is replaced
blue-green since 2026-12-22. The first one took 7 minutes: about 6 to build, then the new web machines
came up beside the old ones, and `worker` and `sync` followed. All 380 requests got an answer, the
slowest in 0.15 s. So a failed request during a deploy is now a bug to look into.
One deploy makes two Fly releases, so `web` shows a number one lower than `worker` and `sync` (335 and 336
on 2026-12-23). That is not a half-done deploy: compare the image tag in `fly machine list --json`, which is
the same on all. A slow request in the first minutes, while the image still builds, is about the old
machines: that day one took 20 s while they were starting. Compare its time with their `created_at`.
Fly's own pages: https://docs.fly.io/launch/deploy and
https://docs.fly.io/blueprints/seamless-deployments (not read in full).

**Prove a style change is live without signing in**: the body of the app's own 307 links its
stylesheets. Curl it *without* `-L` (`-L` follows to WorkOS's login page, whose CSS is not ours,
2026-11-25) and grep them for a new class:
`curl -s https://app.notegruva.no/notesett | grep -oE '/_next/static/[^"\\]+\.css' | sort -u`,
then `curl -s https://app.notegruva.no<path> | grep -c <class>` for each.

`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` is only a GitHub repo secret (not a Fly secret,
not local), so a hand deploy builds without it. Every server action then gets a new ID
once, and a tab opened before the deploy shows "Notegruva er oppdatert. Last inn siden
på nytt" on its next click. The next CI deploy with the key renames them back. That
is accepted (2026-11-19); do not try to read the key out of a running machine.
`email-worker` and `marketing` deploy only when their `paths` changed.

**What Fly does with web machines** (tried on a throwaway app, 2026-12-22; its docs do not say):

- A rolling deploy updates a stopped machine at the same time as the running one, whatever
  `--max-concurrent` says. Blue-green starts a new machine for the stopped one too, and autostop
  stops one of them again later.
- In blue-green the old and the new machines both answer for about 10 s, request by request, also on
  one HTTP/2 connection.
- A release that never passes its check: exit 1 after about 5 min, new machines removed, old ones kept.
- A request that wakes a machine is held until the machine's check passes. The check runs several times a
  second then, not every `interval`.
- `fly-replay: elsewhere=true` wakes a sleeping machine (9 s). `instance=<id>` of a machine that is gone gives
  up after `timeout`.

To try such a thing again, use `fly-trial/` beside this file. It makes an app on Fly, so ask first. Copy the
folder to the scratchpad and run `bash up.sh` there: a stand-in server (`server.js`: listens after 6 s, ready
after 14 s, `/ready`, `/alive`, a file per version), two `web` and two `worker` machines, and a machine to run
the probes on. Then:

- `bash ids.sh`: the machines with group, state and image. Stop one per group for the state production is in.
- `echo v2 > version.txt; bash deploy-bluegreen.sh`: the deploy `fly-deploy.yml` does.
- `bash remote.sh probe.mjs <url>/ 110`: a request every 250 ms; lists slow and failed ones. Start it in the
  background before the deploy.
- `bash remote.sh tabs.mjs <url> 110 yes|no`: opens pages like a browser, with or without the page cookie,
  and counts missing files.
- `bash remote.sh cold.mjs <url>/`: a first visit while every web machine sleeps.

Run the probes with `remote.sh`, not from the laptop: about 35 new connections a second got the laptop's
address blocked for that app. The scripts are the ones used on 2026-12-22, except `up.sh`, which puts the
set-up commands of that day in one file and has not been run as a whole. Destroy the app after.

**Images from the real (private) bucket in a throwaway run** (2026-12-14, to check signed image links): seed with `DEFAULT_STORAGE_MODE=remote BLOB_PATH_PREFIX=<test prefix>` and the AWS vars from `.env.local`, and start the app with the same two; `seed-fake-upload-set.mts` then puts its blank pages in the bucket under that prefix, not `production`. Load the AWS vars in a bash script with `set -a; eval "$(grep -E '^(AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|S3_BUCKET|S3_REGION)=' .env.local)"; set +a`: macOS bash 3.2 silently loads nothing from `source <(...)`, and the S3 client then fails with "Resolved credential object is not valid".

## A throwaway database for a real run (`pnpm dev:db`)

`pnpm dev` runs against the **production** database, so pushing test scans
through the real app pollutes real data. `pnpm dev:db` starts the same
ephemeral Postgres the DB tests use (`initdb`/`pg_ctl` from Homebrew
`postgresql@14`, both on PATH on this machine, which is also why the DB suite
runs here instead of self-skipping), applies the schema, prints
`DATABASE_URL=postgresql://postgres@127.0.0.1:<port>/postgres` and keeps the
cluster alive until Ctrl-C, when it deletes it. Run the app against it with
the URL in the shell, which beats `.env.local`:

```sh
pnpm dev:db                                   # terminal 1: copy the URL it prints
DATABASE_URL=postgresql://postgres@127.0.0.1:<port>/postgres DEFAULT_STORAGE_MODE=local \
  pnpm --filter @notegruva/web run dev        # terminal 2 (skips env:pull)
```

**Never pass the env through an unquoted variable in zsh.** The Bash tool runs zsh, which
does not word-split `$VARS`: `env $COMMON tsx server.ts` sets one variable to the whole
string, so `DATABASE_URL` silently falls back to `.env.local`, which is **production**
(2026-10-28: two local servers in `sync`/`web` roles booted against prod that way). Write the
exports in a `bash` script, and before driving anything, check that the boot log says
`DATABASE_URL is a local Postgres`; abort if it does not. Pattern: start the server, wait for
`ready on`, `grep -q "local Postgres" <log> || { pkill -f "tsx server.ts"; exit 1; }`.

To run the production server (`server.ts`) in a given Fly role locally, set
`NODE_ENV=production FLY_PROCESS_GROUP=<web|sync|worker> PORT=<port> HOSTNAME=127.0.0.1`
and run `pnpm --filter @notegruva/web exec tsx server.ts` after `next build`.

**A worker, end to end:** `.claude/skills/dev-env/local-worker.sh <local DATABASE_URL>` runs `server.ts` as a `worker` (local blobs, no Sentry, no fan-out, `WORKER_IDLE_EXIT_MS=20000` unless set) and aborts unless the boot log says local Postgres. Seed a `note_sets` row and a `pending` `files` row first; the boot loop should take it with no claim (`worker loop started`, then the page done or failed), and the process should exit 0 about 20 s after its last work (`ingest queue empty, stopping the worker machine`), leaving a `machine.life` row with `stopReason: idle`. POST `{"warm":true}` or `{"noteSetId":...}` to `http://127.0.0.1:8099/api/ingest/claim` to drive claims. Used 2026-11-09 to prove self-stopping workers.

`DEFAULT_STORAGE_MODE=local` matters: without it the pages' blobs still go to
the production S3 bucket. Sign-in is still production WorkOS, so the org is
real but the database is empty: expect "Ingen notesett ennå". The boot log
proves which database it uses: `[boot] DATABASE_URL is a local Postgres`.

The app uses node-postgres everywhere (`src/db/index.ts`), so a local URL just
works; no driver switch is needed (until 2026-11-16 the Neon WebSocket driver
needed one).

**Scripts against it** (`cost-report.mts`, backfills, one-off queries): wrap
them in `with-local-db.mts`, which refuses any non-local URL so a script can
never hit production by accident:

```sh
DATABASE_URL=postgresql://postgres@127.0.0.1:<port>/postgres \
  npx tsx apps/web/scripts/with-local-db.mts apps/web/scripts/cost-report.mts --json
```

Seed rows with `psql "$DATABASE_URL"` first (`note_sets` needs only `id` and
`org_id`; `files` needs `original_name`, `mime_type`, `file_size`). This is how
to prove a cost-report change without production reads, which auto mode
blocks.

From the Claude desktop app, start the app through the browser pane's
`preview_start` instead of a shell (seen 2026-11-12). `.claude/launch.json`
is tracked (Storybook entries): read it and add a temporary entry, never
overwrite it (overwritten by mistake 2026-12-14, restored with `git checkout`). Give it
`"runtimeExecutable": "env"` and the variables as the first `runtimeArgs`
(`DATABASE_URL=...`, `DEFAULT_STORAGE_MODE=local`, `LOCAL_BLOB_DIR=<scratch dir>`
to keep test blobs out of `data/blobs`, then `pnpm --filter @notegruva/web run
dev`), port 3000, and delete it afterwards. The pane has its own cookies, not
the user's Chrome ones: the first load lands on the WorkOS sign-in page
(`*.authkit.app`). Ask the user to sign in there, or use Claude in Chrome,
which carries their localhost session (see the smoke-check section below).
The empty database also has no set for their org, so a page to click on has to
be seeded with their WorkOS org id (the pattern is `seedSet` in
`src/lib/image-edits.db.test.ts`). The quickest way to get that id: in the app, open **Flere valg → Nytt tomt notesett** on `/notesett`, then `psql "$DATABASE_URL" -Atc "select id, org_id from note_sets"` gives the set and the org, and pending `files` rows inserted into it make a set that is "processing" with no worker touching it (2026-12-14, used to watch the set page's polling with `performance.getEntriesByType("resource")`). On 2026-12-14 the pane was already signed in to `localhost:3000` (an earlier sign-in had stuck), while Claude in Chrome was not connected: try the pane before asking the user to sign in. To test a hidden tab there, override `document.hidden` with `Object.defineProperty` and dispatch `visibilitychange`; the pane's own "hidden" state does not set it.

**Does a server action re-render the page?** `read_network_requests` lists the action POSTs but often has no body for them. Wrap `fetch` in the page first, then fire the action (a key, a click):

```js
window.__acts = []; const of = window.fetch; window.fetch = async (i, init) => { const h = init?.headers ?? {}; const act = h["Next-Action"] ?? h["next-action"]; const r = await of(i, init); if (act) { const t = await r.clone().text(); window.__acts.push({ body: String(init?.body).slice(0, 120), bytes: t.length, head: t.slice(0, 200) }) } return r }
```

An answer whose first row has `"f":""` and is a few hundred bytes carried no page; one that renders the page is many kilobytes. Used 2026-12-14 to prove the page verdict stopped rendering the set page (124 bytes after the fix). The seeded set (`seed-fake-upload-set.mts`) has blank pages, so the lightbox may be screenshotted there.

A script killed without Ctrl-C orphans the postmaster. `find "$TMPDIR"
-maxdepth 1 -name 'notegruva-pg-*'` finds its data dir; `pg_ctl -D <dir> -m
immediate stop` and `rm -rf <dir>` clean it up.

## Uploading to a fake Styreportalen (`STYREPORTALEN_FAKE=1`)

To click "Last opp" on a set and watch the queue, progress and result without touching
the band's real portal, start the app with `STYREPORTALEN_FAKE=1` (never honored in
production; what the fake does is in the styreportalen-docs skill). Use it with
`pnpm dev:db`, since a sync writes the entry id and parts onto the set. Steps that worked
2026-12-03:

1. `pnpm dev:db`, note the URL.
2. A `bash` script (not zsh variables, see above) that exports `DATABASE_URL=<that URL>`,
   `DEFAULT_STORAGE_MODE=local`, `LOCAL_BLOB_DIR=<scratch dir>`, `STYREPORTALEN_FAKE=1`
   and optionally `STYREPORTALEN_FAKE_DELAY_MS=1500`, then runs
   `pnpm --filter @notegruva/web run dev`. Check the log says `local Postgres`.
3. Your WorkOS org id: open `localhost:3000/innstillinger` in Claude in Chrome and run
   `(await fetch("/innstillinger").then(r => r.text())).match(/org_[0-9A-Za-z]+/)[0]`.
4. Seed a set, from `apps/web` (the `@/` imports only resolve there, not from the repo
   root), with the same `DATABASE_URL`, `DEFAULT_STORAGE_MODE` and `LOCAL_BLOB_DIR`:
   `pnpm exec tsx scripts/with-local-db.mts scripts/seed-fake-upload-set.mts <orgId>`.
   It prints the set id. Its pages are blank images, so screenshots are fine.
5. Open `localhost:3000/notesett/<id>`, click "Last opp til Styreportalen", log in with
   any made-up email and password, confirm "Last opp".

What the seeded set shows (checked 2026-12-04, the stored check before an upload):

- The main button (approved pages) gives a `confirm`: one voice is held back and one is
  sent without a page, so the check waits for an answer. Leave the page and the header pill
  says "1 venter på svar" with the confirm form in its list.
- After that upload, the main button again ends as `NOTHING_APPROVED` (a failed check).
- "Last opp alle stemmer" (the caret) asks with `window.confirm`, which blocks the browser
  extension. Start that check from the page's console instead:
  `fetch("/api/ingest/external/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ noteSetId, pages: "all" }) })`,
  then open the set: it shows the check, then the confirm.
- `STYREPORTALEN_FAKE_DELAY_MS=2500` makes the check last long enough to see "Sjekker".
- Read the state without the UI: `GET /api/ingest/external/status?ids=<id>` (`check`) and
  `GET /api/activity` (`sync`).

Trap: the app keeps local blobs under `$LOCAL_BLOB_DIR/$BLOB_PATH_PREFIX`, and
`.env.local` (from Fly) sets `BLOB_PATH_PREFIX=production`, while a script run outside
Next defaults to `development`. A page the app cannot find fails the check with
`ENOENT ... /production/cleaned/...`. The seed script reads the prefix from `.env.local`.

Trap when seeding pages by hand: leave `group` out of `files.assigned_instrument`
(`{ name, key, voice }`) or use a real group. A made-up one (`"clarinet"`) builds no voice
row, so every page shows under "Ukategorisert" and "Last opp" says no page is approved.

## Smoke-checking the running app in Chrome

**No screenshot with a real page in view** (owner rule, 2026-11-20). Sheet music
is licensed and a screenshot goes to the model. The running app shows real pages
on a note set, in the staging area, in the lightbox and in every thumbnail, also
against a local database once real scans are uploaded to it. On those views, check
with text: `read_page`, `get_page_text`, `find`, `javascript_tool`. A screenshot is
fine where no page image is on screen (the sign-in page, an empty list, a
settings page). For how something looks, use Storybook, which draws fake sheets
(the preview-ui skill). The Read gate (`.claude/hooks/sheet-image-gate.sh`) blocks
opening a stored page image directly, but it cannot see what a screenshot shows.

**Use Claude in Chrome (`mcp__claude-in-chrome__*`), not the desktop app's
built-in browser pane (`mcp__Claude_Browser__*`).** The pane is a separate
browser with no localhost cookie: `preview_start` / `navigate` there lands on
`*.authkit.app` "Sign in" every time, and you cannot sign in for the user.
Seen 2026-10-28 (lightbox proximity loading), where the browser check was
dropped because of it. Start the server with `pnpm dev:web` in the background
(it pulls `.env.local` from Fly first), then drive it from Chrome.

The Claude-in-Chrome extension opens `http://localhost:3000/...` with the
user's existing localhost session cookie (production WorkOS, which has
`localhost:3000/callback` registered), so no login step is needed as long as
the app runs on **port 3000**. Two traps: a `screenshot` or `wait` sent right
after `navigate` can fail with "Can't interact with browser-internal or
unparseable URLs" while the navigation commits; call `tabs_context_mcp` and
retry. And opening a set's page writes `last_opened_at` (the "Ny" marker
stamp), so against the production database even a smoke check leaves that one
footprint.

The cookie does expire: a navigate that lands on `*.authkit.app/?client_id=…`
("Sign in") means the localhost session is gone, not that the app is broken.
Do not sign in on the user's behalf; ask them to open `localhost:3000` in their
own Chrome and log in, then retry. Seen 2026-10-19, three days after the same
cookie had worked.

### Checking how images load (lightbox preloading, caching)

Learned 2026-10-28 while proving the lightbox proximity preloader:

- **Request order: log it, don't read it from resource timing.** On localhost
  (HTTP/1.1, 6 connections) Chrome reorders image fetches, so
  `performance.getEntriesByType('resource')` start times look shuffled. Patch the
  `HTMLImageElement.prototype` `src` setter and log only `!this.isConnected`
  elements: that catches `new Image()` preloads. React sets a rendered
  `<img>`'s `src` with `setAttribute`, so the patch never sees the visible card.
- **Which voice is that file id?** Thumbnails' `aria-label` is the file name
  ("Scanned-i…"), not the voice. Map a thumb's horizontal centre to the nearest
  carousel label (`Flute`, `clarinet 2` …); duplicates stack in the same column.
- **Did the browser cache work?** Count server hits:
  `grep -c "api/files.*variant=cleaned"` on the `pnpm dev:web` output. A second
  lightbox open that adds no lines means the 302 and the image both came from
  the browser cache (each 302 costs ~75 ms server time in dev).
- **Preview-first:** poll the big `<img>` every 25 ms after a variant switch
  (ArrowDown) and read `complete` plus the parent's computed `backgroundImage`.
  A new `<img>` has zero width until it loads, so do not filter it out by size.

If port 3000 is already held by a `next-server` whose cwd is this worktree, it
is the user's own `pnpm dev`, most likely open in front of them: hot reload
already serves the edits, so check against it (`find` in the Chrome tools
reports a link's `href`, which is faster than a screenshot for "does the button
go where it should"), leave it running, and skip the `rm -rf apps/web/.next`
half of the backend skill's rebuild rule.

**Does an action load the page twice?** Signed in on localhost, open the network list, do the
action once, and count: the action is one `POST` to the page's own address, and each extra load is
a `GET` of the same address with `_rsc=` in it. An action that calls `revalidatePath` should have
the `POST` and no such `GET`. Written 2026-12-22 from the code (staging area, **Analyser på nytt**),
not run yet: that session only had the built-in pane, which has no localhost session.

## Headless smoke check against a production build

When the question is "does Next emit this tag / serve this route" rather than
"does the UI look right", skip `pnpm dev` and drive the real build:

```sh
pnpm env:pull --dev                                   # fills apps/web/.env.local from Fly (needs fly auth)
cd apps/web && ./node_modules/.bin/next build         # route list shows app/ metadata files as ○ /icon.svg etc.
./node_modules/.bin/next start -p 3000 &              # .env.local is read at start, not at build
curl -s --retry 30 --retry-connrefused --retry-delay 1 -D - -o /dev/null localhost:3000/icon.svg
```

Signed out, **every page 307s**: `/` to login and `/login` on to WorkOS, so
there is no public HTML to grep for the header or `<head>`; the 307 body still
carries the root layout's `<link rel="icon">` tags, but anything rendered in
the page body needs the signed-in Chrome check above. Anything the middleware
in `src/proxy.ts` does not exclude also 307s, which is how a new public file
(an icon, a manifest) silently breaks for signed-out visitors: add it to the
matcher's exclusion group and rebuild before trusting the curl.

## Setting a production secret

`fly secrets set -a notegruva KEY=value` applies immediately and rolls every machine —
both process groups, including the 8 stopped workers. When the secret belongs to code
that is **not deployed yet** (a branch in flight), stage it instead:

```sh
fly secrets set --stage -a notegruva KEY=value
```

It then shows as `Staged` in `fly secrets list` and applies on the next `fly deploy`,
with no pointless restart of an image that ignores it. Never add a production secret to
`apps/web/.env.local` — see the `SENTRY_DSN` reasoning in the backend skill.

To give two apps the same secret without printing it or putting it in a command's arguments,
pipe it, stage it on both, and compare the digests in `fly secrets list` (2026-12-10, `OMR_SECRET`):

```sh
S="$(openssl rand -hex 32)"
printf 'NAME=%s\n' "$S" | fly secrets import --stage -a notegruva-omr
printf 'NAME=%s\n' "$S" | fly secrets import --stage -a notegruva
```

`fly secrets deploy -a notegruva` then applies it in under a minute when the workers are idle
(it kept the 11 machines). Wait for a running Fly Deploy to end first, and gather all secrets
before it, so the machines roll once. Creating a Fly token and piping it into
`gh secret set` was refused by the auto-mode check that day: ask the owner for that step.

`fly auth whoami` first: an agent shell often has no token even when the user's terminal
does, and you cannot log in for them.

## Where a one-off tsx script can live

The repo root has no runtime deps (only `turbo`) and its `package.json` is not
`"type": "module"`. So a script in root `scripts/` cannot `import sharp` / `pdf-lib`
itself, and a `.ts` file there fails on top-level `await` ("not supported with the
cjs output format"). Put a spike or tool that needs those deps under
`apps/web/scripts/<name>.mts` (or a folder of `.mts` files), run it from `apps/web`
with `npx tsx scripts/<name>.mts`, and import package source by relative path
(`../../../../packages/core/src/...`, `../../../../packages/ocr/src/paddle.ts`); those
resolve their own deps from their package. `.env.local` is then at `../../.env.local`
relative to the script. Example: `apps/web/scripts/spike-director-score/`.

## Adding a dependency (the cooldown wall)

`pnpm-workspace.yaml` sets `minimumReleaseAge: 10080` — nothing published in the last
7 days may be installed. Plain `pnpm add <pkg>` therefore fails for many packages, and
the two errors mean different things:

| Error | What it means |
|---|---|
| `ERR_PNPM_NO_MATURE_MATCHING_VERSION` | The cooldown working as intended — that version really is too new. Pin an older one. |
| `ERR_PNPM_MISSING_TIME` | npm's *abbreviated* metadata for that package has no `time` field, so pnpm cannot evaluate the cooldown **at all** and refuses. Not a policy violation — an unevaluable one. `npm view <pkg> time --json` still shows the dates. |

Try the unpinned form first: `pnpm add <pkg>` (no version) resolves to the newest
version old enough to pass, with no bypass (used for `@workos-inc/widgets`,
2026-10-16). It only fails on `ERR_PNPM_MISSING_TIME` packages; then use the recipe.

The recipe that works (used to add `@sentry/node`, 2026-09-01):

1. `npm view <pkg> time --json` → pick the newest version published **more than 7 days ago**.
2. `pnpm --filter @notegruva/web add <pkg>@<exact-version> --config.minimumReleaseAge=0`
   — a per-command override, so the repo-wide policy file is untouched. Filter from the
   root rather than `cd`-ing (see the common skill).
3. Check what the transitive tree actually pulled (`git diff pnpm-lock.yaml`), get each
   new package's publish date, and pin anything inside the window via `overrides` —
   otherwise step 2's bypass quietly drags in packages published yesterday.
4. `pnpm install --frozen-lockfile` to prove the lockfile the Docker build will use is clean.

Two traps:

- **`overrides` must go in `pnpm-workspace.yaml`, not `package.json`.** pnpm 11 ignores
  the root `package.json`'s `pnpm.overrides` block — the `sharp` entry sitting there is
  dead and never reaches the lockfile. Only `overrides:` in `pnpm-workspace.yaml` shows
  up in the lockfile's own `overrides:` section, which is how you verify it applied.
- **Editing `minimumReleaseAge*` in `pnpm-workspace.yaml` forces a full re-resolve** of
  every workspace importer, which then fails on unrelated packages with the same
  missing-`time` problem (e.g. `typescript` in `apps/marketing`). Prefer the per-command
  `--config.minimumReleaseAge=0` over widening `minimumReleaseAgeExclude`.

Workspace packages are exempt from all of this: `pnpm add "@notegruva/<pkg>@workspace:*"`.

To move a dependency of a dependency inside the range its parent already allows (the
lockfile keeps the old pick until told otherwise): `pnpm -r update <pkg> --depth 99`.
pnpm 11 rejects `--depth Infinity`. Check that the lockfile diff holds only that package
(2026-11-10: ppu-ocv 3.1.0 to 3.3.0 under ppu-paddle-ocr, 15 lines).

### Rebasing a branch that added one

`pnpm-lock.yaml` conflicts on any branch that added a dependency while `main` added
another. Don't hand-merge the YAML — take the base's copy and let pnpm regenerate:

```sh
git checkout --ours pnpm-lock.yaml     # during a REBASE, --ours is main, not your branch
pnpm install --config.minimumReleaseAge=0
git add pnpm-lock.yaml && git rebase --continue
```

The cooldown flag is needed again here: the base lockfile has none of your entries, so
the install has to re-resolve them and hits the same missing-`time` wall. Afterwards
check the lockfile really carries **both** sides — your packages *and* whatever
importer main added (`grep -n "apps/<new-app>:" pnpm-lock.yaml`). Getting `--ours`
backwards silently drops one side and still installs cleanly.

Conflicts in `.claude/skills/*/SKILL.md` are routine on any branch that isn't merged the
same day — parallel sessions keep appending to the same files. They are almost always
additive on both sides, so keep both blocks (main's first) rather than choosing; then
re-read what main added, since it may contradict something you wrote.

## Validating a change

- UI/visual → `.claude/skills/preview-ui/SKILL.md` (Storybook + headless screenshots).
- Pipeline behaviour at runtime → `.claude/skills/diagnose/SKILL.md` (dev API, psql, `[pipeline]` logs).
- Marketing site → `.claude/skills/validate-marketing/SKILL.md`.
- Run the `packages/core` suite on an idle machine. The orientation tests in `src/orient/orient.pixel.test.ts` have a 5 s limit and time out when a Docker probe or another OCR run uses the CPU at the same time (2 of 408 failed that way on 2026-11-10). Rerun that file alone before you read it as a regression.
