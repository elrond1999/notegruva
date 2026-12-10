# Tasks: the cut-off check measures in millimetres

- [x] `extractPageImage` returns the page's size in mm with the image, also for a turned page (proof: `pdf-split.test.ts`)
- [x] `findScanCut` marks ink within 3.1 mm, and judges no page of unknown size (proof: `scan-cut.test.ts`)
- [x] The worker passes the size to the check (proof: `scan-cut.db.test.ts`)
- [x] `pnpm ops recheck-scan-cut` removes marks the check no longer makes (proof: `scan-cut-recheck.db.test.ts`, and a dry run on production)
- [x] The new code judges the stored marks as the proposal's table says (proof: the dry run: 238 kept and 312 cleared, 230 and 318 expected, explained in the proposal)

Always last:

- [x] Tests and typecheck pass (the repo has no linter)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
