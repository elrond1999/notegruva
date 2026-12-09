# Tasks: Delete all of one organization's data

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] `lib/org-data.ts`: which rows and blobs belong to an org, the busy check, the row delete (proof: `src/lib/org-data.test.ts`, `src/lib/org-data.db.test.ts`)
- [x] `pnpm ops delete-org`: dry run and `--execute` over S3, database and WorkOS (proof: `src/ops/commands/delete-org.test.ts`)
- [x] Agreement section 13 says 3 months (proof: `src/lib/agreement.test.ts`)
- [x] Dry run against production prints a plausible count for a demo org

Always last:

- [x] Tests, typecheck and lint pass
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`, and the privacy skill
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
