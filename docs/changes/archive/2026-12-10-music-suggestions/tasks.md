# Tasks: Matching pages by their music, behind a flag

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

Pure parts:

- [x] The staff detector moves from the spike into `@notegruva/image` (`detectStaves`, `staffWidth`, `measureStaffWidth`), and the spike imports it (proof: `packages/image/src/staves.test.ts`; the same widths as the study's on 80 of its 83 pages, and one pixel of 2,000 off on three)
- [x] Extract stores `staffWidth` for every page (proof: `extract-stage.pixel.test.ts`)
- [x] Bar facts as a checked shape, and `barScore` / `musicMatch` in `@notegruva/core`, a port of the study's `llr_sw` (proof: `packages/core/src/music/match.test.ts`, with a fixture of invented tunes scored by the study's Python; and the same scores as the study's on all 352,380 pairs of its 840 pages, to the fifth decimal)
- [x] The plan and the verdict, pure: candidate sets by staff width within 1%, up to three named reference pages a set, `MUSIC_PLACE`, `MUSIC_SUGGEST`, two sets named when close (proof: `packages/core/src/music/pass.test.ts`)
- [x] The reader of homr's output, MusicXML to bar facts, in Python (`apps/omr/bar_facts.py`; proof: `apps/omr/test_bar_facts.py`, and the fixture above)

The web app:

- [x] Flag `music` in `org-features.ts` (proof: `org-features.test.ts`)
- [x] Tables `omr_jobs` and `music_matches`, blob category `bars` (schema, `syncSchema`, a hand-written migration, `resetDb`)
- [x] `/api/omr/claim`, `/api/omr/page?file=<id>`, `/api/omr/result`, `/api/omr/stopped`, behind `OMR_SECRET`, 404 without it (proof: `omr-routes.db.test.ts`, `omr-jobs.db.test.ts`, `omr-auth.test.ts`)
- [x] Starting the OMR machine through the Machines API (proof: `omr-machine.test.ts`)
- [x] The pass: queue after grouping, score when the batch's pages are read, place the clear matches, keep the rest (proof: `music-pass.db.test.ts`, with made-up bar facts)
- [x] `loadStaged` shows a stored match as a suggestion, "samme musikk"; a text suggestion wins; taking and refusing are logged with `from: "music"` (proof: `staging-match.test.ts`, `staging-suggestion-text.test.ts`, `music-pass.db.test.ts`)
- [x] Cost: `omr.page` rows, the `machine.life` row of group `omr`, the reading-music column in `cost-report.mts`, **Notelesing** in *Kostnad*, `checkWorkerHours` and `fly-cost-watch.yml` (proof: `service-cost.db.test.ts`, `metrics/omr.test.ts`, `cost-view-model.test.ts`, `cost-alerts.db.test.ts`)
- [x] `pnpm ops music-pass --batch <batchId>` and `pnpm ops music-report --days N` (proof: `registry.test.ts`, `ops/commands/music.test.ts`, `music-report.db.test.ts`)
- [x] Deleting a page, a set or an org takes the bar facts and the two tables' rows with it (proof: `org-data.test.ts`, `org-data.db.test.ts`, `music-pass.db.test.ts`)

The service:

- [x] `apps/omr`: claim, download, read with homr, post bar facts; temp folder deleted per page; logs ids, timings and the kind of a failure only; two ONNX threads a session; stops after two idle minutes; `Dockerfile`, `fly.toml`, `README.md` with the credit for homr and its weights (proof: `apps/omr/test_service.py` with a stand-in reader and a stand-in app; the image builds, and in it, with no network, the real reader loads its models and answers `NoNotes` for a blank page. Not proven here: the real reader on a page with music, inside the service. That is the first thing to look at after a deploy)
- [x] Review notes kept for the decisions in the proposal and the ones made while building (16, kept for the branch; posted when the PR is opened)

Waiting for the owner's yes, each one asked by itself: create the Fly app
`notegruva-omr`, set the secrets, deploy, enable the `music` flag, run
`music-pass --execute` on a real batch.

Always last:

- [x] Tests, typecheck and lint pass (`turbo run typecheck`; the fast tests of every package from `@notegruva/image` up, 1,397 in the web app; 24 Python tests in `apps/omr`. The repo has no lint config: the type check is the static check)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/` (the delta was first brought in line with what was built)
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
