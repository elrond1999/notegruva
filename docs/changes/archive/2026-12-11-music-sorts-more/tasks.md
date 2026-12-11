# Tasks: Music sorts more pages by itself, and suggests less

In order. Tick each task when it is done and checked.

- [x] Core rules: levels 25/15, suggest 15 (batch) and 20 (other sets), the own-set lead for a page in a set by scan order, sets that share music, other sets without staff width and with up to six read references (proof: `packages/core/src/music/pass.test.ts`)
- [x] Web pass: candidates from every set of the org, scan-order pages of the batch, moves through `movePagesFromSets`, a set still being analyzed waits for the sweep, pages a person placed stay (proof: `apps/web/src/lib/music-pass.db.test.ts`)
- [x] Suggestions below 15 already stored are no longer shown (proof: `music-pass.db.test.ts`)
- [x] Rehearse on a local copy of the pilot org (`pnpm dev:db`): run the pass on a batch, count placements and moves against the printed text

Always last:

- [x] Tests, typecheck and lint pass
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
