# Tasks: Read text in every direction

- [x] Core: `readTurnedLines` reads the page turned 90°, -90° and 180° and places each line on the upright page (proof: `packages/core/src/pipeline/stages/turned-lines.test.ts`)
- [x] Extract stores the lines as `turnedLines`, timed as `ocr.turned`, a failure only loses them (proof: `packages/core/src/pipeline/stages/extract-stage.test.ts`)
- [x] Parser: `turnedStaffLabels`, and `parse` makes a page with three or more turned instrument labels a score (proof: `packages/parser/src/turned.test.ts`)
- [x] The turned lines reach every place that parses a page: analyze, dedupe's score check, batch grouping's page evidence, both replay scripts
- [x] The browser never gets the turned lines (`extractForBrowser`)
- [x] End to end on the cleaned *That's Entertainment* score page: extract, then parse, gives a score page with the wind staves (before: a drums part)
- [x] Sweep on a random sample of stored pages: none of 125 pages (100 part pages, 19 score pages, 6 instrument lists) gets turned labels

Always last:

- [x] Tests, typecheck and lint pass
- [x] `delta.md` is applied to `docs/use-cases.md` and `docs/spec/`
- [x] Folder moved to `docs/changes/archive/<YYYY-MM-DD>-<name>/`, status `done`
