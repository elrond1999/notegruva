# Tasks: the organization flags follow WorkOS Feature Flags

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] `getOrgFeatureFlags(orgId)` in `lib/auth.ts`: the slugs WorkOS lists as enabled for the org, cached for 60 seconds, last answer reused when WorkOS fails (proof: `apps/web/src/lib/org-metadata.test.ts`)
- [x] `orgHasFeature` reads it, for all three flags; metadata enables nothing (proof: `apps/web/src/lib/org-features.test.ts`)
- [x] The music pass and the staging area follow it (proof: `music-pass.db.test.ts`, `omr-routes.db.test.ts`)
- [x] `.claude/skills/workos-docs/org-flags.mts` shows each org's flags and plan through the app's own code
- [x] Read-only run against Production: `music` enabled for the one org it serves, disabled for the others (proof: `org-flags.mts`)
- [x] The skills and the OMR README name the Feature Flags page, not the metadata

Always last:

- [x] Tests and typecheck pass (the repo has no lint script)
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
