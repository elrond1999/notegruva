# Tasks: the cut-off check measures in millimetres

- [ ] `extractPageImage` returns the page's size in mm with the image, also for a turned page (proof: `pdf-split.test.ts`)
- [ ] `findScanCut` marks ink within 3.1 mm, and judges no page of unknown size (proof: `scan-cut.test.ts`)
- [ ] The worker passes the size to the check (proof: `scan-cut.db.test.ts`)
- [ ] `pnpm ops recheck-scan-cut` removes marks the check no longer makes (proof: `scan-cut-recheck.db.test.ts`, and a dry run on production)
- [ ] The new code judges the stored marks as the proposal's table says (proof: the dry run's count)

Always last:

- [ ] Tests, typecheck and lint pass
- [ ] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [ ] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
