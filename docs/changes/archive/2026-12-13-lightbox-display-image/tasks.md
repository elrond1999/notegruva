# Tasks: A display-size image for the lightbox

In order. Tick each task when it is done and checked. Name the test or the
validate skill that proves a task where there is one.

- [x] `generateDisplay` (1600 px, WebP q85) in `@notegruva/image`, re-exported by core (proof: `image-edit-render.test.ts`, size parity with the browser)
- [x] `display` blob category, `files.display_blob_url` column (schema + `instrumentation.ts`), deleted with the page and the set (proof: typecheck, `display-backfill.db.test.ts`)
- [x] The worker stores it wherever it stores the preview; a failure leaves it null (proof: web test suite)
- [x] Image route `variant=display`, falling back to cleaned (proof: harness, `variants.mjs` check: no cleaned request until zoom)
- [x] Lightbox: display in `src`/`srcset`, cleaned only when zoomed, display behind it while it loads (proof: `gesture-check.mjs`, `keys-check.mjs`)
- [x] Image edits: the browser draws the display image, the server checks and stores it, Safari's PNG turned into WebP; the server fallback makes it too (proof: `image-edit-upload.test.ts`, `image-edits.db.test.ts`, `scripts/image-edit-browser-check.mts` in Chromium, Firefox, WebKit)
- [x] `pnpm ops backfill-display-images` (proof: `display-backfill.db.test.ts`)
- [ ] Backfill run on the owner's Mac after the deploy (`pnpm ops backfill-display-images --execute`)

Always last:

- [x] Tests, typecheck and lint pass
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
