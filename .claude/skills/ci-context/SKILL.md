---
name: ci-context
description: Read GitHub Actions runs for this repo and see where the time and the billed minutes go, per workflow, job, step and vitest file. Use when CI is slow, when the CI minutes run out, or before changing a workflow. Auth is the existing `gh` login.
---

# CI context

CI for tests is two workflows (since 2026-12-01):

- `.github/workflows/ci.yml`: one `Test` job on every PR that touches code. It runs
  the fast tests (every test file without `.pixel.` in its name) with
  `turbo run test --affected`, then the web type check. No OCR tools, no shards.
- While CI does not run (minutes used up), run the pixel tests by hand before a merge: plain
  `npx vitest run` in each package and in `apps/web` includes them, `--exclude '**/*.pixel*'`
  leaves them out. On 2026-12-10 only a pixel test showed that a rule change broke the
  whole-page flow.
- `.github/workflows/ci-pixel.yml`: the pixel tests (`*.pixel.test.ts`: real OCR on
  page images, in core, ocr and web) as `Pixel tests (n/2)`, one `vitest --shard`
  each. It runs only for a PR that touches its `paths` list. A push to main that
  changes the lockfile only saves the caches (apt .deb files, PaddleOCR models, pnpm
  store), because a PR can read main's caches but not another PR's.

The repo is public (seen 2026-12-15 with `gh repo view --json visibility`). Until
December 2026 it was private, and this line said so: a private repo gets the 2-CPU
standard runner and every job is billed rounded up to a whole minute. A public repo
is said to get a larger standard runner and free minutes: read the "Set up job" log of
a run and GitHub's docs before relying on either number, since nothing here has
measured it after the change.

Vitest places files in shards by a sha1 of the path, not by duration, so adding or
renaming a pixel test can move a slow file into the busy shard. `vitest list --shard`
ignores the flag. To check balance, pass durations (laptop seconds here, 2026-12-01):

```bash
node .claude/skills/ci-context/shard-plan.mjs packages/core 2 --match=.pixel. orient.pixel.test.ts=75 split.pixel.test.ts=36 extract-stage.pixel.test.ts=24 mask.pixel.test.ts=23 paddle.pixel.test.ts=12 analyze-stage.pixel.test.ts=10 clean.pixel.test.ts=7
```

On 2026-12-01 that gave core 64s / 126s, and with ocr and web about 97s / 169s.

## Where did a run spend its time?

```bash
.claude/skills/ci-context/ci-timings.sh <run-id> <job-id>
```

Both ids are in the job URL: `.../actions/runs/<run-id>/job/<job-id>`. Prints step
durations, the packages turbo picked, and the 20 slowest vitest files.

Gotchas:
- `gh api .../jobs/<id>/logs` refuses to print because of ANSI colours. Use
  `gh run view --log --job <id>` (the script does).
- The log has both real escape codes and literal `^[[..m` text. Strip both before grepping.
- Turbo prints each task's output as one group when the task ends, so log timestamps
  inside a group are not when that task started.

Each package shards on its own, so run `shard-plan.mjs` for every package with pixel
tests (core, ocr, web), not only core.

The two sections below are from the old single workflow with 3 shards. The file names
are the current ones.

## After sharding (run 41595658044, 2026-11-03, all 9 packages, caches cold)

Total 4m39s. Jobs 188s / 198s / 276s. Shard 3's test step is 184s: orient 137s,
clef-detect 33s, clean 24s. Setup is ~1.5 min per job (`pnpm install` 24 to 36s).
Cold apt install 15 to 40s, Paddle model download 6 to 8s.

Re-run with warm caches (same run, attempt 2): 4m27s. Apt install 2s, Paddle download
skipped. But every OCR file ran 15 to 75% slower (orient 159s, paddle 34s with cached
models): runner speed varies a lot between runs, so compare one run against another
only with that in mind, and look at step times (apt, download), not test times, to
judge a cache change.

## Before sharding (run 41592536759, 2026-11-03, PR touching parser + core)

Total ~7.5 min. Setup + `pnpm install` ~45s, apt OCR deps 51s, core tests 5m40s.
Core's time is almost all six OCR files run one at a time (`--no-file-parallelism`):
orient 138s, split 70s, extract-stage 54s, paddle 28s (mostly the PaddleOCR model
download to `~/.cache/ppu-paddle-ocr`, not cached in CI), analyze-stage 23s, clean 19s.
Every other test file is under 1.3s.

## Where do the billed minutes go?

```bash
.claude/skills/ci-context/ci-minutes.sh 300                 # per workflow / event / job
.claude/skills/ci-context/ci-minutes.sh 300 --steps Test    # step totals for jobs named "Test…"
```

Reads the last N runs of every workflow. GitHub bills each job rounded up to a whole
minute, so a 14s job costs 1 minute; the script counts it that way. Only successful
and cancelled runs are counted: when the minutes are used up, runs fail at once with
no jobs. Run it again after a workflow change to check the saving.

Measured 2026-12-01, before the fast/pixel split (runs of 13 to 18 Nov): PR CI ~10 billed min per run (65% of all),
Fly Deploy ~3 per merge, CI on push to main ~2 per merge (cache warming only),
Marketing Preview Teardown 1 per PR close, Fly Cost Watch 1 per run (8 a day).

Test times on a laptop before the split, files one at a time (2026-12-01): core 213s, of which 7 files
are 187s (orient 75, split 36, extract-stage 24, mask 23, paddle 12, analyze-stage 10,
clean 7); web 142s, of which `process-and-store.pixel.db.test.ts` and
`original-scan-flow.pixel.db.test.ts` are 65s (they run the real page pipeline) and the 93
non-database files are 35s one at a time but 6s with `--fileParallelism`; every other
package under 15s. For per-file times: `vitest run --reporter=json --outputFile=<f>`.

After the split, on the same laptop: the fast run of web is 37s (non-database files in
parallel, database files one at a time; see `apps/web/vitest.config.ts`), of core 6s,
every other package under 8s. Expected billed minutes per PR run: about 2 for a PR
that runs only `ci.yml`, about 10 more when `ci-pixel.yml` runs too. Not measured in
CI yet: the minutes were used up when this was written.
