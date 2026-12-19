# Tasks: Two voices of each sure note set, read as its music reference

- [x] Rules: which voices to try, when two match, reference pages beside named pages (proof: `packages/core/src/music/reference.test.ts`, `pass.test.ts`)
- [x] Columns `music_reference` and `music_reference_step` (schema, `instrumentation.ts`, `drizzle/0043`)
- [x] Ask for a reference when an analysis is done, and pick it in the sweep (proof: `music-reference.db.test.ts`)
- [x] Compare waiting pages when a set becomes sure (proof: `music-reference.db.test.ts`)
- [x] `pnpm ops music-reference --org <orgId>` (proof: `music-reference.db.test.ts`; on production only after the deploy, since it reads the new columns)
- [x] The built picker, run read-only on the pilot library, finds about as many sure sets as the replay (50 of 117 against 59; 7 of the other 9 wait for unread pages)

Always last:

- [x] Tests and typecheck pass (the repo has no linter, see the `common` skill)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`

After the deploy (the owner's yes first): `pnpm ops music-reference --org <orgId> --execute` for the pilot org.
