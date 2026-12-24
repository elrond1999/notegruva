---
name: common
description: Shared TypeScript and code style conventions for the Notegruva monorepo
---

# Common Conventions

## TypeScript strict patterns

- Never use `any` — use `unknown` + narrowing instead
- Prefer discriminated unions over type assertions
- Use `satisfies` over `as` when validating object shapes
- Prefer narrowing (`instanceof`, `in`, truthiness checks) over casting
- Use `interface` for object shapes, `type` for unions and computed types

## Formatting

- No semicolons, double quotes, trailing commas, lines up to about 120 characters.
- **Don't run Prettier on an existing file.** The repo has no Prettier config and the code is hand-formatted, so `npx prettier --write` (even with `--no-semi --print-width 120`) rewraps dozens of lines you did not touch and buries the real diff (seen 2026-10-28 on `notesett/page.tsx`). Edit by hand in the surrounding style; if a formatter already ran, `git checkout` the file and redo the edit. New files too: with no config and no flags it adds semicolons everywhere (seen again 2026-11-19, the home page rows). Write new files in the house style; if you must format one, use `--no-semi --print-width 120` on that new file only.

## ESM

- `.js` extensions in relative imports in `packages/*` (TypeScript resolves `.ts` → `.js`)
- **Not in `apps/web/src`:** there, import app modules as `@/lib/x` with no extension. `next build` cannot resolve `./x.js` to a `.ts` file, while `tsc` and vitest accept it, so the mistake passes CI and first breaks the Fly deploy (2026-11-02). `apps/web/src/test/no-js-imports.test.ts` fails on it. The only exception is `server.ts` itself. A module it loads is in `src/` and bundled too, so it imports siblings as `./x` with no extension (see the frontend skill).
- **A script in `apps/web/scripts` that loads app code** (anything with an `@/` import) runs from the repo root only with `npx tsx --tsconfig apps/web/tsconfig.json ...`, or from `apps/web`. Otherwise: `Cannot find package '@/lib'` (2026-11-23). `tsc` does not check `scripts/`: use a throwaway tsconfig that extends the app's and includes only the script.
- `"type": "module"` in every package.json
- Barrel `index.ts` re-exports for each package's public API

## Naming

- camelCase for functions and variables
- PascalCase for types, interfaces, and React components
- kebab-case for filenames (e.g., `page-filing.ts`, `queue-table.tsx`)

## Immutability

- `const` over `let`, never `var`
- Spread / `map` / `filter` over mutation
- No reassignment — compute values upfront or use ternaries

## Exports

- Named exports preferred (no default exports except Next.js pages/layouts)
- Barrel `index.ts` at package root re-exports public API

## Per-org behaviour: a feature flag, not a one-off helper

When something should apply to some orgs only, add a flag to `ORG_FEATURES`
(`apps/web/src/lib/org-features.ts`) and use the generic
`orgHasFeature(orgId, flag)` / `withOrgFeature(orgId, flag, fn)`. Do not write
a helper named after the one feature (`withOrgAi` was rejected by the owner,
2026-11-13). The same goes in general: prefer the generic mechanism that takes
a key or definition over a function per case.

## Error handling

- Graceful fallbacks: empty arrays `[]`, empty strings `""`, sensible defaults
- `try/catch` around external I/O (filesystem, network, OCR)
- `err instanceof Error ? err.message : "Unknown error"` pattern for catch blocks
- No custom error classes

## Testing

- vitest for all packages
- Colocated test files: `foo.test.ts` next to `foo.ts`
- `describe` blocks for grouping, descriptive `it` names in plain English
- Import from relative `.js` paths in tests (same ESM rules; tests are not bundled, so this is fine in `apps/web` too)
- **Write `beforeEach(() => { mock.mockReset() })` with braces.** A function returned from `beforeEach` runs as the test's cleanup, and `mockReset()` returns the mock itself, so the arrow form calls the mock once more after every test. With a mock that throws, the test fails with that error even though every assertion passed (2026-12-13, `invitations.test.ts`: "Error: 404" pointing at the mock).
- **Run the test suite with nothing heavy beside it.** `pnpm -r test` runs core's files in parallel, and some core tests keep vitest's 5 s default. With a CPU-heavy script running at the same time (a mask measurement over the fixtures, 2026-11-20) nine tests timed out, none of them about the change. A test that does heavy pixel work itself sets its own timeout (`vi.setConfig({ testTimeout: 60_000 })` at the top of the file, as `packages/core/src/mask/mask.pixel.test.ts` does).
- **The web suite in 84 s instead of 140** (measured 2026-12-23, same 1,854 tests): the `db` files run one at a time in one process, but each vitest process starts its own Postgres, so shards can run side by side. Only when `TEST_DATABASE_URL` is unset: with it set they share one database and wipe each other's rows. From `apps/web`, in one command:
  ```bash
  for i in 1 2 3; do npx vitest run --project db --shard $i/3 & done; npx vitest run --project unit & wait
  ```
  Shard 2 is the slow one (108 s beside other work, 2026-12-23) and prints little for a while: compare its finished files with `npx vitest list --project db --shard 2/3 --filesOnly` before calling it hung.
  Count the files over the four outputs: `wait` does not pass on a failure.
- **A known flaky test:** "keeps the version a member picked in use, whichever id sorts first" (`run-dedupe.db.test.ts`) failed 1 of 6 runs on a clean HEAD and 1 of 6 with changes (2026-12-23). Likely cause, not proven: page ids are random, and when the page to pick is already the one in use, `promoteVersion` returns early and stamps no `versionPickedAt`. To tell a flake from your own bug, repeat the one test (`-t "<name>"`) on your tree and on a copy of HEAD (`git archive HEAD | tar x -C <scratch dir>`, with links to the two `node_modules`).
- **Only timeouts, and a file that "took" an hour: the Mac slept.** A test run started while the owner is away can sit through a sleep (lid closed, on battery). The clock keeps going, so every test that was running fails with "Test timed out", and vitest prints a duration in the thousands of seconds for the file (`orient.pixel.test.ts ... 5213434ms`, 2026-11-20). That is not a result. Check with `pmset -g log | grep -E " (Sleep|DarkWake|Wake) " | tail` and `ioreg -r -k AppleClamshellState -d 4 | grep AppleClamshellState` (`Yes` is a closed lid). `caffeinate -i` does not hold a closed lid on battery awake: the second try failed the same way. Wait for the owner, or count only the files that finished in normal time.
- **A test that runs OCR or heavy pixel work on a page image is a pixel test: name the file `*.pixel.test.ts`** (`*.pixel.db.test.ts` for a web database test). Every other test file is a fast test. CI runs the fast tests on every PR (`ci.yml`, `vitest run --exclude '**/*.pixel.*'`) and the pixel tests only when a path listed in `.github/workflows/ci-pixel.yml` changes (`pnpm --filter <pkg> test:pixel`, which is `vitest run .pixel.`). So: keep a fast file free of tesseract, poppler and PaddleOCR (the fast job fails when one is used), move a single real-OCR case out of a fast file into a `.pixel.` file beside it (`analyze-stage.pixel.test.ts`), and when a new pixel test covers code outside that `paths` list, add the path. Locally `pnpm test` still runs both groups.
- **Test fixtures: real pages are not in the repo.** A real scanned page is licensed sheet music, so it lives in the private fixtures folder: `$NOTEGRUVA_FIXTURES`, or `~/notegruva-fixtures` (moved there 2026-12-05, to make open sourcing possible). Its layout mirrors the repo (`<folder>/packages/core/src/orient/fixtures/x.png`). In a test, get the folder with `privateFixtures(join(import.meta.dirname, "fixtures"))` and gate every test on the pages it reads: `it.skipIf(!hasFixtures(pageA, pageB))` (both from `test-support/private-fixtures.ts`). A clone without the folder runs the rest, and a folder with only some pages (an outside contributor gets a subset) skips the tests whose pages are missing instead of failing; until 2026-12-18 the gate was `hasPrivateFixtures` (the folder exists), and a partial folder failed 46 tests. A page read at `describe` level is read only when `hasFixtures(page)` (the body runs even when the describe is skipped). No `if (!existsSync(x)) return` in a test body: that passes silently instead of skipping. `.gitignore` refuses images under `fixtures/`. Synthetic pages drawn in code (`packages/core/src/mask/fixtures/synthetic-sheet.ts`) and OCR text (`score-page-scans.json`) stay in the repo. CI has no copy of the folder, so it skips those tests.
- **CI picks tests from the changed files** (`.github/workflows/ci.yml`): per package with `turbo --affected`, and inside `apps/web` by the view/logic rule. A `.tsx` or `.css` file is view code, a `.ts` file is logic. A PR that changes only view files skips the web tests and gets the type check plus `src/test/` (`pnpm --filter @notegruva/web test:structure`). So in `apps/web`: name a test `.test.ts`, never `.test.tsx`, and never import a value from a `.tsx` file in a `.ts` file (`import type` is fine). `src/test/view-imports.test.ts` enforces both.

### DB integration tests (apps/web)

- `apps/web/vitest.config.ts` resolves the `@/` → `src/` alias and registers a
  `globalSetup` (`src/test/pg-global-setup.ts`) that provisions one Postgres for
  the whole run: it uses `TEST_DATABASE_URL` if set, else spins up an **ephemeral
  local cluster** via `initdb`/`pg_ctl` (real postmaster → real concurrency, so
  `FOR UPDATE SKIP LOCKED` and stale sweeps test faithfully — an in-process
  engine can't). Schema = the committed `drizzle/*.sql` migrations + the
  idempotent `syncSchema()` from `instrumentation.ts`.
- Name DB tests `*.db.test.ts` and gate them with `describe.skipIf(!hasTestDb)`
  so they self-skip when no Postgres binaries exist (a dev machine without
  Postgres). CI runs them since 2026-11-10: it puts the runner's Postgres on
  PATH and sets `REQUIRE_TEST_DB=1`, which makes the global setup throw
  instead of skipping. Before that, CI skipped every DB test unseen. Use the
  helpers in `src/test/db.ts`: `connectTestDb()` (injects a node-postgres
  drizzle into `@/db` via the `__setDbForTests` seam), `resetDb()` in
  `beforeEach`, and `seedNoteSet`/`seedFile`.
- DB tests may live in several files (one per lib module, like
  `note-set-split.db.test.ts`): the run shares a single database, so
  `vitest.config.ts` sets `fileParallelism: false` and files run one at a
  time. Without that, parallel files race on `resetDb()`'s truncate and a test
  fails with a foreign-key error on rows another file just wiped.
- If the global setup dies with `type "external_ingest_status" does not exist`
  (code 42704) before any test runs, a migration alters a type that only
  `syncSchema` creates. `applyMigrations` tolerates 42704 since 2026-10-28;
  keep it that way rather than reordering migrations.
- Time cutoffs in raw `sql` (e.g. `max(updated_at) < cutoff` in a `HAVING`):
  pass the Date as `sql.param(date, files.updatedAt)` so drizzle encodes it
  like the column does. And never compare a row stamped "just now" against a
  JS `new Date()` with `<=`: Postgres keeps microseconds and JS only
  milliseconds, so the row can be "later" than now and the test flakes when
  the full suite runs fast. Drop the clause for a zero window instead.
- `pnpm --filter @notegruva/web typecheck` (`tsc --noEmit`) is clean on main
  since 2026-11-10 and CI runs it on every web change, test files included.
  A type error in a test now fails CI.
- For logic that calls into heavy externals (OCR/VLM/storage), inject a fake:
  `drainQueue` takes a `processFile` override; mock `@/lib/run-dedupe` for
  ready-check tests.
- To prove what the **real worker pipeline** does per page (which stages run, how
  often, what gets stored) without the dev app, run `preparePageAndStore` in a
  `*.db.test.ts` on a fixture page from the private fixtures folder (see *Test fixtures* below) with an
  in-memory `BlobStorage` and a recording metrics sink
  (`setMetricsSink({ record: (e) => events.push(e) })` from `@notegruva/telemetry`,
  `resetMetricsSink()` in `afterAll`), then count events by `stage`. Real
  orient + OCR + clean + split runs: about 7 s per page, so give the test its own
  timeout. `src/lib/process-and-store.pixel.db.test.ts` is the pattern (it caught
  rehearsal-mark detection running twice per page, 2026-10-26).
- **The whole of Phase 2 (dedupe, analyze, store) can run for real in a
  `*.db.test.ts`**, with no network. Seed each page's `extract` stage run with
  `ocrText`, `lines`, `rawLines`, `pageHeight`, `imageHash` and
  `ocrUpscaled: true` (without `rawLines` and `ocrUpscaled` analysis reads the
  image from storage and runs OCR again), `vi.stubEnv("ANTHROPIC_API_KEY", "")`
  so analysis uses its heuristics and calls no model, then
  `dropLastRun`, insert the three note-set stage runs (`dedupe`
  pending, `analyze` and `store` blocked) and call `runDedupe`, which chains
  into the rest. Check `pipeline_status` is `done` afterwards: a stage that
  fails is caught inside the run. Give pages image hashes far apart
  (`ff00…`, `00ff…`) unless they are copies of one page: the dedupe stage
  matches within 5 bits, voice dedupe within 15. Set `created_at` by hand when
  a test compares upload times. `src/lib/run-analyze.db.test.ts` is the
  pattern (2026-11-11).
- **Never assume which of two seeded ids "sorts first".** Ids are random, and
  JS `[a, b].sort()` (code-unit order) disagrees with the `localeCompare` the
  dedupe order uses whenever the two differ in case or punctuation, so such a
  test passes alone and fails now and then in the full run (2026-11-12). Loop
  over both ways round (`bothWays` in `run-dedupe.db.test.ts`), or decide the
  order with a field the code reads first (`sortOrder`).
- In a Phase 2 test, a page that reads no instrument is stored as `cover`
  unless its `cleanAnalysis.imageType` is `"sheet"`. A real music page has
  that, and rules for label-less music pages (a cut label,
  `completeCutLabels`) only look at such pages, so patch it on after
  `seedPage` (`seedSheet` in `run-analyze.db.test.ts`).
- A plain unit test cannot import a lib module that (even indirectly) imports
  `@/lib/auth`: the WorkOS SDK pulls `next/cache`, which vitest cannot resolve
  ("Cannot find module '.../next/cache'"). `@/lib/org-plan` is one such import.
  Keep pure logic in its own file with no such imports (`page-move-plan.ts`
  next to `note-set-split.ts`), or `vi.mock` the offending module as the
  `*.db.test.ts` files do.

- A server action (`app/actions.ts`, `app/notesett/[id]/actions.ts`) can run for real in
  a `*.db.test.ts`: `vi.mock` `@/lib/auth` (`getOrgId`, `getOrganizationName`),
  `next/cache`, `next/navigation` and `@workos-inc/authkit-nextjs`, then import it. A
  mocked `getOrgId` also makes the real org gate testable, and a route's `GET` can be
  called directly. Set `LOCAL_BLOB_DIR` to a temp folder before the first `getStorage`
  (it caches the provider) and delete the folder in `afterAll`.
  `src/lib/original-scan-access.db.test.ts` is the pattern. An action that reads a
  page again (`applyImageEdit`) runs the same way with real sharp on a generated PNG:
  also `vi.mock` `@notegruva/core/pipeline/stages/extract-stage` so no OCR runs
  (`src/lib/image-edits.db.test.ts`, 2026-11-12; `storeImageEdit` there shows how to
  pass a `FormData` with image blobs to an action). Use it before saying an action
  "was not tried for real".

## Real pages never go to an AI model

Sheet music is licensed (owner rule, 2026-11-20). An agent that opens an image
sends it to its model vendor, so an agent never opens a real page as scanned:
not a fixture page in the private fixtures folder, not a downloaded blob, not a source
PDF. `.claude/hooks/sheet-image-gate.sh` refuses those Reads. Look at a masked
copy instead (`npx tsx .claude/skills/diagnose/mask-page.mts <image or URL>`,
staves covered); the diagnose skill has the details. Tests and local tools use
the real pixels freely: that never leaves the machine. Model calls are off by
default everywhere (`ai-policy`), so a test that exercises a model task uses a
fake provider and says `setAiDefault(true)` for its file.

## Tooling

- ast-grep for code search and structural matching
- pnpm monorepo: `pnpm -r build` to build all, `pnpm -r test` to test all
- `npx tsx <file>` for running TypeScript directly during dev
- No ESLint in apps/web (no binary, no config, as of 2026-10-23): type-check with `tsc` and look at the UI in Storybook; don't go looking for a lint step.
- `npx tsc` fails here ("not the TypeScript compiler you are looking for") —
  use `pnpm exec tsc` or `./node_modules/.bin/tsc`
- A fresh worktree needs `pnpm install` **and** `pnpm --filter "./packages/**" -r build`
  before anything in `apps/web` runs: until the packages have a `dist/`, `tsc`
  reports `Cannot find module '@notegruva/*'` on dozens of files and vitest dies
  on `Failed to resolve entry for package "@notegruva/telemetry"` (seen 2026-10-25).
  Neither is about your change.
- **After a rebase or a pull, build the packages again.** `dist/` is not cleaned, so a file main removed stays there and still loads: on 2026-12-15, after PR 60 dropped the Gemini provider, core's tests died on `Cannot find package '@google/genai' imported from packages/vlm/dist/gemini.js` until `pnpm --filter "./packages/**" -r build` rebuilt `registry.js`.

### A script that asks for a password

Read it with stdin in raw mode, copying `askHidden` in `apps/web/scripts/portal-login-check.mts`.
Patching readline's `_writeToOutput` to hide the echo does not work under tsx: it printed a
real password in clear on 2026-10-27. Test a hidden prompt with a dummy value first:
`(sleep 4; printf '\r'; sleep 3; printf 'dummy\r') | script -q /dev/null npx tsx <script>`.

### The shell's directory persists between commands

A bare `cd apps/web` at the start of one command silently changes where **every
later command** runs, including ones written to be run from the repo root. This
has repeatedly caused edits and test runs to fail *silently* while the commit
that followed went ahead anyway — a `git commit` in the wrong directory still
succeeds, it just commits less than intended.

So: **never leave a command in a different directory than it started.** Either
run from the root with a package filter, or make the `cd` absolute and
self-contained within the single command:

```sh
pnpm --filter @notegruva/web test          # preferred — no cd at all
cd /abs/path/to/worktree/apps/web && pnpm exec vitest run   # if a cd is needed
```

After any command that changed directory, verify the next one landed where you
think: `git status --short` showing an unexpectedly empty or foreign tree is the
usual first symptom.

### Another session may be editing the same checkout

`git status` can show modified files you never touched (seen 2026-10-26: `note-set-ready.ts`,
`note-set-merge.ts`, `note-set-split.ts` and spec hunks changed mid-session). Treat them as
someone else's work in progress: stage your files by name (never `git add -A`), and for a file
you both touched build a patch of your hunks only and `git apply --cached` it. Before a merge
that would overwrite such a file, `git stash push -- <their files>`, merge, then `git stash pop`;
and avoid `git checkout <branch>` in a shared checkout, it moves their edits to your branch.

### Opening a PR: screenshots for every visible change

Before `gh pr create`, read the *Shape of a commit and a PR here* part of
`.claude/skills/dev-env/SKILL.md`. The rule that is easiest to miss: a PR with a
significant change to what a person sees (app UI, an email, the marketing site)
gets a `## Screenshots` section, as a hint for the user of what the PR was about
(a hook, `pr-screenshots-gate.sh`, blocks `gh pr create` without it). Shoot the states with the preview-ui skill, upload with
`.claude/skills/dev-env/pr-shots.sh <branch> <png>...` (the script pushes to the
never-merged `pr-screenshots` branch and prints the Markdown; the repo is public, so
upload story shots only, never a shot with a real page or a member's name in view),
and paste the lines into the body. Adding them after the PR is open is fine:
`gh pr edit <n> --body-file <file>`, after checking the PR is still open.

### The worktree's branch can be renamed under you

The git status at session start names the branch, but it can be renamed during the
session (seen 2026-10-20: `hk/when-upload-note-sets-…` became `hk/reupload-note-set-pages-…`
while the worktree folder kept the old name). `git push origin <name from the start>`
then fails with "src refspec … does not match any". Read `git branch --show-current`
right before pushing or opening a PR. The new name can be unrelated to the work
(2026-10-25: a branch made for the batch email came back as
`hk/grouping-noise-titles`); if it is, `git branch -m hk/<what-the-work-is>` before
pushing, so the PR branch describes the change.

### zsh: an unmatched glob aborts the whole command

The shell is zsh. `rm -f hostkey* && next-step` fails with *"no matches
found"* when nothing matches, and everything chained after it silently never
runs (`rm -f` does not save you; zsh errors before `rm` starts). Name files
explicitly, or quote the pattern for tools that expand it themselves.

The same hits `grep -rn foo src --include=*.ts`: zsh reads `--include=*.ts` as a glob, finds no such file and stops with *"no matches found: --include=*.ts"* before grep runs. Quote it: `--include="*.ts"` (hit twice in one session on 2026-11-13).

### zsh: `kill $pids` with several pids, and no `$PIPESTATUS`

`pids=$(lsof -ti :3000); kill $pids` fails with *"illegal pid: 28698\n33111"*:
zsh does not word-split the variable, so two pids arrive as one argument. Pipe
instead: `lsof -ti :3000 | xargs -r kill`. And `${PIPESTATUS[0]}` is bash; zsh
spells it `$pipestatus[1]` (lowercase, 1-based), so a `cmd | grep …; echo
${PIPESTATUS[0]}` status check prints nothing and reads as success.

### Changing `.github/workflows/ci.yml` or `ci-pixel.yml`: check the pieces locally

- **Run a shell snippet from the workflow with `bash -c '…'`.** The tool shell is
  zsh, and the same `grep -v … | grep -qv …` pipeline gave another exit code
  there than in bash (seen 2026-11-10). CI runs bash.
- **Ask turbo what a change would test** in a throwaway worktree, so your own
  uncommitted files do not count: `git worktree add --detach <scratch>/wt HEAD`,
  touch the files, then from it
  `TURBO_SCM_BASE=HEAD <repo>/node_modules/.bin/turbo run test --affected --dry=json | jq '[.tasks[] | select(.task == "test" and .command != "<NONEXISTENT>") | .package]'`.
  It needs no install. Remove it with `git worktree remove --force`.
- **turbo drops env variables it does not know.** A variable set on a workflow
  step (or in your shell) reaches a `turbo run` task only when its name is in
  that task's `env` or `passThroughEnv` in `turbo.json` (PATH, HOME and a few
  more always pass). `REQUIRE_TEST_DB` did nothing until it was listed
  (2026-11-10). Check with the variable set and the task run through turbo,
  not with `vitest` directly.
- **A test that reads other packages' source needs its own CI step.** CI picks
  tests per package (`turbo --affected`), so a repo-wide rule test only runs
  when its own package counts as affected: a test in `packages/vlm` does not
  run for a change in `apps/web` or `packages/core`. Give such a test an
  unconditional step in `ci.yml`, as `vendor-sdk-imports.test.ts` has
  (2026-12-15). The web app's `src/test/` rules are safe: every package
  change affects the web app. A PR that changes only `scripts/`, `apps/omr`,
  `apps/email-worker` or `apps/marketing` does not start `ci.yml` at all.
- `actionlint .github/workflows/ci.yml` is installed (Homebrew) and also runs
  shellcheck on the `run:` blocks.
- The step timings of a past run: `gh run view <id> --json jobs`, and
  `gh run view <id> --log | grep "Test Files"` shows passed and skipped counts.

### `tsc --noEmit` in apps/web is clean, and CI checks it

The two old failures (`ingest-fanout.test.ts`, `ingest-queue.db.test.ts`) were
fixed on 2026-11-10. CI runs `turbo run typecheck --filter=@notegruva/web` on
every web change (the "Check web" step in `.github/workflows/ci.yml`), so any
`error TS` line is yours. Run it through turbo, or build the packages first:
without their `dist/` the output is full of `Cannot find module '@notegruva/*'`.
