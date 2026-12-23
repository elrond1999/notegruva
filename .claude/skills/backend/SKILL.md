---
name: backend
description: Core, parser, and CLI package patterns for the Notegruva monorepo
---

# Backend Conventions

Read `.claude/skills/common/SKILL.md` first — it covers shared TypeScript and code style.

## Package separation

- `@notegruva/image` — provider-swappable raster ops + pure-pixel algorithms. Leaf package (only depends on sharp).
- `@notegruva/ocr` — OCR engines behind an `OcrProvider` registry, plus clef/key template detection. Depends on image.
- `@notegruva/vlm` — vision-language model providers behind a `VlmProvider` registry. Depends on image.
- `@notegruva/core` — orchestration + sheet-music domain logic. Imports from image/ocr/vlm/parser; the facade clients import from.
- `@notegruva/parser` — pure text parsing (OCR output → structured data). No I/O, no side effects.
- `@notegruva/log` — vendor-neutral logging + operational alerting. Leaf package, no vendor dependency.
- `@notegruva/cli` — thin CLI wrapper. Delegates to core/parser, no business logic here.

Dependency direction is acyclic: image (leaf) ← ocr, vlm ← core ← cli / apps/web. Domain orchestrations that *consume* the primitives (orient/clean/split, pipeline stages) stay in core. The generic image-manipulation and the model/engine selection live in the leaf packages.

## Provider registries (image / OCR / VLM)

Each capability sits behind a factory + module-registry, mirroring the web app's `getStorage`:

- **Image** (`@notegruva/image`): `getImageOps()` returns the active `ImageOps` (default `SharpImageOps`); `registerImageOps(ops)` swaps it. `ImageOps` is the only place sharp is called in the moved modules — `grayscaleRaw` is resize-then-grayscale (matches the existing call sites); `rgbRaw` returns color pixels for saturation analysis. dHash pre-downscales then hashes through these ops.
- **OCR** (`@notegruva/ocr`): `getOcrProvider()` selects by `OCR_PROVIDER` (default `paddle`); `registerOcrProvider(name, factory)` adds engines. `OcrLineRaw` is the line shape (`PaddleLine` is a back-compat alias). `detectWithPaddle`/`detectWithTesseract`/`recognizeWith*` are kept as thin wrappers so call sites change minimally.
- **VLM** (`@notegruva/vlm`): `getVlmProvider()` selects by `VLM_PROVIDER`; `registerVlmProvider(name, factory)` adds providers. **A provider is a vision model on our own machines, never a vendor**: a request carries the page image, and a page image never goes to a model vendor (spec, `organizations.md`, *Model vendors get text, never a page*). No model is installed, so nothing is registered and `getVlmProvider()` answers a provider that is never available. The Anthropic and Gemini providers and the OpenAI skeleton were removed on 2026-12-15 (git history has them, with the Gemini eval notes). The package owns *which model answers*; the **sheet-music prompts + reply parsing stay in core** (`packages/core/src/vlm-tasks/`), so a different VLM serves the same task unchanged. Providers are guarded by `available()` and the task degrades to `null`/`[]` when unavailable.
- **A vendor SDK may be imported in one file only**: the analyze stage, for its text call. `packages/vlm/src/vendor-sdk-imports.test.ts` fails on an import of a vendor SDK or a vendor API host in any other file under `packages/`, `apps/` or `scripts/`, on a vendor SDK in another `package.json`, and on an image payload in the analyze stage. CI runs it on every run of `ci.yml`. A new text call to a vendor needs the owner's yes, then a line in that test's allow-list.

### Which LLM model ids are live (updated 2026-12-15)

One vendor call, text only:

- **Analyze stage** (text-only metadata LLM): `NOTEGRUVA_ANALYZE_MODEL` env, default still `claude-haiku-4-5-20251001` in `packages/core/src/pipeline/stages/analyze-stage.ts`. Haiku 5.5 was tried and held back: it obeys the prompt's "every credit MUST come from an explicit credit line" rule literally, so an unlabeled composer name in the top-right credit block (e.g. "Trygve Hoff" above "Arr.: Haakon Esplo") is dropped, where Haiku 4.5 names it composer. Fix the prompt (credit-block convention) and replay real sets before switching. Haiku 5.5 also rejects `temperature`/prefill/`budget_tokens` and thinks by default, so raise `max_tokens`.
- Prod (Fly app `notegruva`) sets no `VLM_PROVIDER` / `NOTEGRUVA_ANALYZE_MODEL`. Check with `fly secrets list -a notegruva`.

To check for newer models: the `claude-api` skill's model table.

Validate a vision model (one on our own machines) with `scripts/eval-rehearsal-marks.mts`. Only `MODE=local` runs today: the two model modes sent real pages to a vendor and have no provider left; their code and baselines stay in the header for the day a local model exists (`MODE=single-shot` decides whether banding is needed). It exits 1 whenever any page fails, so the `MODE=local` baseline 10/12 exits 1 and prints `undefined`, which is not a crash; its page cache `data/eval-pages/` is gitignored, so copy it from the main checkout into a fresh worktree to skip the fetch. Thinking models may write prose before the answer: parsers must tolerate it, never turn an unparseable reply into "nothing found".

`VlmProvider.transcribe` returns a `VlmReply` (`{ text, model, usage }`), not a bare string: core's `transcribeRecorded` (vlm-tasks) turns every call into an `llm.call` row in `stage_timings` with the tokens the provider billed, and the analyze stage's `callLlmMetadata` does the same. A new provider fills `usage` with the tokens its model counted; a new model call anywhere in core goes through `recordLlmCall` from `@notegruva/telemetry` so the cost report (`apps/web/scripts/cost-report.mts`) sees it. Vision tasks and `detectRehearsalMarks`/`clean()` take an optional context (`noteSetId`, `fileId`, `pageNumber`); pass it through, otherwise the row cannot be traced to a note set.

When adding a new provider/engine, register it in the relevant package's registry and select it via the env var — never branch on provider inside core.

### Adding a note-set stage to core

A pure stage the web app calls directly (`voice-dedupe-stage.ts`, `piece-cluster-stage.ts`) takes three edits beyond the file and its test: an `exports` entry in `packages/core/package.json` for `./pipeline/stages/<name>` (apps/web imports stages by subpath, and `pipeline/index.ts` deliberately re-exports only their types), the type re-exports in `packages/core/src/pipeline/index.ts`, and `pnpm --filter @notegruva/core build` before `tsc` in apps/web can resolve the import (it reads `dist/`). Keep the stage pure and give it the data run-analyze already has; when it needs something the analyze output lacks (per-page title and arrangers, 2026-10-25), add the field to `AnalyzePageResult` rather than re-running the parser in the web app. Stage executors (e.g. `ExtractStageInput`) accept an optional `ocr?`/`vlm?` override that defaults to the registry; the web/CLI callers pass nothing.

Core keeps thin re-export shims (`ocr/paddle.ts`, `ocr/tesseract.ts`, `ocr/clef-detect.ts`, `ocr/claude-vision.ts`, `image/dhash.ts`, `preview/index.ts`, `clean/pixels.ts`, `clean/detect-photos.ts`) so existing in-core import paths and the `@notegruva/core/preview` subpath keep working.

## Parser patterns

- Core (its tests, the diagnose replays) imports `@notegruva/parser` from `dist/`, so after a parser change run `pnpm --filter @notegruva/parser build` before core's vitest, or core silently tests the old parser (2026-11-09: a new analyze-stage test failed until the rebuild).
- `analyze-stage.pixel.test.ts` holds the real-OCR analyze test ("finds 25 voices on den-store-stjerna conductor score") with a 120 s timeout. Run in the full `src/pipeline/stages/` suite it can take 7 minutes and fail on the timeout; run alone it takes about 13 s. A timeout there is load, not a regression.
- The same goes for three tests in `src/orient/orient.pixel.test.ts` ("den-store-stjerna sheet music", "notes flipped image") on vitest's default 5 s: on 2026-11-17, with other sessions loading the machine (load average 24), they timed out in the full core run and even alone, and passed with `npx vitest run src/orient/orient.pixel.test.ts --testTimeout=120000`. Check that before suspecting your change.
- Quick check of how one label parses: a `.mts` file that imports `parse` from `packages/parser/src/index.ts` by absolute path, run with `npx tsx <file>` (no build needed), printing `parse(label).instruments`. Try the OCR forms of a flat too: "B♭", "Bb", "Bh", "B". Aliases that start with a key ("bb bass", "eb bass") are plain text, so each flat form must be listed; on 2026-11-20 "B♭ Bass" and "Bh Bass" matched nothing while "Bb Bass" was a Bb tuba.
- A new alias can steal a line from another name: on a line naming several instruments without a shared-part separator, the longest alias wins. On 2026-11-20 adding "bariton" moved a Dutch "Tuba. Euph. Bb en 2e Bariton Bb" page from tuba to baritone. Before keeping an alias, run `ocr-census.mts pages` over a prod export with the HEAD parser and with yours (`pnpm --filter @notegruva/parser build` between, the census imports `dist`) and `diff` the two outputs: section E lists every page whose voice changes.
- Shorter for the same check: copy `packages/parser/dist` of `origin/main` to a scratch folder and run `npx tsx .claude/skills/diagnose/parse-diff.mts <old dist> <export.csv> --labels` (diagnose skill). It lists only the pages whose page type, own label or title change, old reading against new. To see where a word stands before making it an alias, `line-census.mts <export.csv> '<regex>' --reads` counts its lines over all stored pages.
- **A new instrument name takes three edits** (2026-12-10, `tenor drums` and `synthesizer`): the entry in the dictionary in `instruments.ts`, its section in `INSTRUMENT_TO_GROUP` (`groups.ts`; `groups.test.ts` fails without it), and `WHOLE_WORD_ALIASES` when an alias starts ordinary words ("synth" in "synthetic"). Make only the whole printed label an alias: a word that also stands as an equipment note inside the music ("Tenor Drum", a bare "Toms") changes the reading of pages that never had it as a label. The title stop words in core's `group-pages.ts` need no entry: a line read as an instrument is never a title.
- Clef facts live in one place: `hasVariableClef` (baritone, euphonium: real T.C. and B.C. editions) and the always-bass list in `instruments.ts`. Every other instrument has one fixed clef, so a clef on its label means another edition, and the parser drops a clef that only names the normal one ("Tuba B.C."). Use `hasVariableClef` instead of a new instrument list.
- Words after which a line names other parts than the page's own (a cue, "with", "w/") live in `OTHER_PARTS_PATTERN` in `instruments.ts`. `matchInstruments` matches only the text before them and keeps the whole line as the raw label. Add a new such word there, not as a filter in a caller. Before adding one, count it in prod OCR (the `rawLines` query in the diagnose skill) and replay all sets (`replay-sweep.sh`, with `--titles` too: the rule also decides which lines the title pass may use).
- **A voice name can be a shared part** (2026-11-11): one sheet whose label names several instruments has `name` = the canonical names joined with "+" in label order (`trombone+baritone+bassoon`) and a `label` with the printed text. So a name is not always in the alias list. Never look a name up in a table yourself: use `getInstrumentGroup` (group of the first name), `hasVariableClef` (follows the first name), `sharedPartNames` / `isSharedPart` (`packages/parser/src/groups.ts`). Because the name differs, every key built from `name` already keeps a shared part apart from a plain part: do not add special cases for that. Show a voice with `sharedVoiceHeading` (`apps/web/src/lib/voice-heading.ts`), which prefers the label. Rules and limits: docs/spec.md, *Shared parts*.
- **A voice name can also be a part named by its label** (2026-11-12): `NAMED_PARTS` in `instruments.ts` ("Bass Line Reinforcement"). Deliberately not a canonical instrument: its entry has the shape of a hand-made voice (`label`, key "", voice 1), and its section is in `INSTRUMENT_TO_GROUP`. Use `namedPartOf` to ask; rules in docs/spec.md, *Parts named by their label*.
- **A label cut at the left edge is not the parser's to decide** (2026-11-12):
  `readCutLabel` reads "LARINET 3" as the end of a name and returns every
  instrument that ends that way; `completeCutLabels` in core's analyze stage
  picks one only when exactly one voice of the set fits. `matchInstruments`
  never uses it, so do not add cut forms as aliases any more ("rumpet" is an
  old one). A whole name that happens to end like an alias goes in
  `CUT_LABEL_OWN_NAMES` ("Althorn", "Guitar"). Rules and limits: docs/spec.md,
  *A label cut at the left edge*. Prove a change with `replay-sweep.sh`: on
  2026-11-12 the rule changed one page in all of prod.
- A test that needs stacked label lines must put them close together: without line boxes `foldLabelBlock` takes the next line only when it is at most 4% of the page height down. `makeFile` in `analyze-stage.test.ts` spaces lines 5% apart, so it never folds; the `page` helper in the "shared parts" tests does.

- **`overview` is the instrument list, `score` a page of the full score** (2026-11-17). Both name every instrument; `readScoreLayout` (`packages/parser/src/score.ts`) tells them apart by layout. Code that means "a page that names the band" (grouping's title pages, the merge stage's title fallback, piece split, the splitter's guard) must check both; code that means "the parts the set holds" (expected voices) reads the list, the score only when there is no list. Rules: docs/spec.md, *Score pages and instrument lists*.
- **A score page's title is notation, except on page 1** (2026-11-17). The parser's largest line on an inner score page is a dynamic or a staff label ("o mip", "20 mf", "Hns. 2 1 5"), different on every page. Code that compares titles across pages must not trust a score page's title on its own: the piece-cluster stage keeps it only when a non-score page reads the same title (`withConfirmedScoreTitles`). Treating score pages as title pages (weight 3) without that made every score a piece of its own.

- Phased extraction pipeline: credits → instruments → title (each phase excludes lines matched by prior phases)
- Confidence scoring: 0–1 scale, computed as fraction of fields successfully extracted
- Graceful fallback: empty strings for missing title/arranger, empty arrays for missing instruments/credits
- Pure functions — no I/O, no side effects, deterministic output from input
- Types in dedicated `types.ts`, exported via barrel `index.ts`

## Clean pipeline — crop, orientation, and skew

The `packages/core/src/clean/` pipeline detects and corrects crop, orientation, and skew for scanned sheet music.

**Crop** (`crop.ts`): Scans inward from each edge to find the first row/column with significant ink (≥2 consecutive rows/columns with ≥5 dark pixels below threshold 200). Uniform padding (25px at analysis resolution) is added outside detected content bounds.

**Edge profiles**: During crop detection, `computeCropWithProfiles` collects per-column/per-row first-ink positions near each detected edge. These profiles encode content boundary geometry and are used for both skew and orientation detection.

**Skew** (`detect-skew.ts`, called from `orient/`, not from `clean()`): projects the ink onto rows at each tilt from -15° to 15° (1° steps, then 0.1° around the best) and takes the tilt with the highest variance, which is the one the staff lines have. No peak (under 1% better than 0°, or the end of the range) falls back to regression on the edge profiles. `orient/skew-correction.ts` turns the reading into the rotation: a sweep with a peak decides alone. Never average it with an angle from OCR boxes: PaddleOCR v5 boxes are upright, so that angle is always 0. Measure a change with `page-tilt.mts` (diagnose skill).

**Orientation** (`detect-orient.ts`): Sobel edge energy ratio classifies staff lines as horizontal or vertical; content aspect ratio from profiles breaks ties. Disambiguation (0 vs 180, 90 vs 270) uses **text gravity** — connected-component analysis on text-sized ink blobs (4-35px tall at 800px width) measures average center-of-mass offset from bounding-box center. Upside-down glyphs have positive vertical gravity; upright glyphs have negative. Requires ≥20 components; falls back to crop-relative ink density (first/last 5% of crop box) for near-blank pages.

**Pipeline** (`index.ts`): Downscale → blank check → crop+profiles → orientation → skew → apply transforms. No `sharp.trim()` step or `hasScannerBorder` gate — detection always runs.

## Core patterns

- `async/await` for all I/O (filesystem reads, OCR calls, PDF splitting)
- Filesystem-as-database: library directory scanned at runtime (no separate DB for CLI workflow)
- Deterministic file naming: same metadata → same output path (enables overwrite-on-rescan)
- Slugification: lowercase, replace non-alphanumeric with `-`, trim leading/trailing hyphens

```ts
function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
}
```

- Library path format: `<song-slug>--arr-<arranger-slug>/<instrument-slug>-<part>.<ext>`
- If no arranger, folder is just `<song-slug>`

## CLI patterns

- `citty` for command routing, `consola` for logging, `@clack/prompts` for interactive UX
- CLI delegates to core/parser — no business logic in command handlers
- Imports from `@notegruva/core` and `@notegruva/parser` (workspace packages)

## OCR engines

The project uses a layered OCR approach with automatic fallback. The engines live in `@notegruva/ocr` behind the `OcrProvider` registry (see "Provider registries" above):

- **PaddleOCR (primary)**: `ppu-paddle-ocr` (PP-OCRv5) accepts Buffer directly — no temp files. Falls back to `@gutenye/ocr-node` (PP-OCRv4, file-path-only) if v5 fails to initialize. Engine selection is lazy and cached in `packages/ocr/src/paddle.ts`. Keep `installBoxPixelCrop` and `enableCpuMemArena: false` there: without them one page peaks at 6-7 GB in a worker instead of ~1.5 GB (diagnose skill, *Per-page memory peak*). Keep the `@napi-rs/canvas` override in `pnpm-workspace.yaml` too (`~1.0.13`; before 1.0.8 every `drawImage` from a canvas copied the whole page, `paddle-memory.test.ts` guards it), and keep ppu-ocv at 3.2.0 or later in the lockfile, since those ask for canvas 1.x themselves. ppu-paddle-ocr 6.x is not a drop-in upgrade: its defaults change the models and shrink full-page scans (measured in the diagnose skill). Check memory with `.claude/skills/diagnose/page-memory.mts` after a ppu-paddle-ocr or @napi-rs/canvas upgrade.
- **Tesseract (orientation scoring)**: Native `tesseract` binary via stdin pipe for 0/180 text readability comparison in the orient stage. Uses `--psm 11` (sparse text). Gracefully skipped when not installed.
- **Vision model (symbol detection)**: the slot for a fallback for clef/key signature detection when template matching isn't confident: any `VlmProvider` (a model on our own machines), via core's `vlm-tasks/`. None is installed, so template matching is all there is.
- **Rehearsal marks (local-first)**: `detectRehearsalMarks` runs the free pixel+OCR detector first (`findEnclosedGlyphCandidates` in `@notegruva/image` + Paddle on masked interior crops, `core/src/orient/rehearsal-local.ts`); the VLM (a model on our own machines, none installed) is only a fallback when local finds zero letters. Result semantics: `marks: []` = positive "no letters" claim, `marks: null` = unknown (all detectors failed) — keep that distinction intact through `cleanAnalysis` and the web completeness checks, and prefer this local-first + bounded-fallback shape for new vision-adjacent detectors. Detection runs **once per page image**: the worker path (`preparePageSlices`) calls `clean(buf, { detectRehearsalMarks: false })` and detects per voice slice in `processCleanedAndStore`; the page-level `rehearsalMarks: null` there means "not analysed yet", not a failure. Running it in both places doubled the OCR + Haiku cost per page (2026-10-25 batch). `process-and-store.pixel.db.test.ts` counts the `rehearsal.local` timing rows on real pages and fails if it comes back.

**Extract stores OCR text as read; meaning is decided at read time.** The extract stage keeps what OCR read (`rawLines`, `marginLines`) and does not filter it down to the one value a feature needs. The parser reads meaning from the stored text when grouping or suggesting (`footerFingerprints`, `marginFingerprints`), so a better parser works on old pages without new OCR. The owner asked for this on 2026-11-20, when a first version kept only the store's order number from the margin line and dropped the rest. A new OCR pass (another region, another orientation) gets its own stored field of lines, plus a parser function beside `footerFingerprints`. If that text holds personal data, list it in the `privacy-docs` skill.

**Save an extract result with `storedExtract` (`lib/stored-extract.ts`), never by listing its fields.** Until 2026-12-11 four places listed them by hand and left out `marginLines` and `staffWidth`: the stage read them on every page, no stored page had them, and nothing failed, because the readers treat a field as optional. After adding a field, check the saved row, not the stage's return value (`stored-extract.db.test.ts`). In production: `.claude/skills/diagnose/prod-sql.sh "select k, count(*) from stage_runs s cross join lateral jsonb_object_keys(s.result) k where s.stage='extract' and s.status='done' group by 1"`. Two queries send the stored result to the browser (the set's page and `getFileStatuses`, which polls). Both select `extractForBrowser` from the same file, which takes out `marginLines` (a buyer's name and email): add any other field with personal data there, and never select `stageRuns.result` for the client.

`detectWithPaddle`/`detectWithTesseract` accept `Buffer | string` and return `OcrLineRaw[]` (`PaddleLine` alias). The OCR package checks the Tesseract binary lazily via `packages/ocr/src/which.ts`; core keeps its own `util/which.ts` for poppler checks in the PDF path.

## PDF splitting

- **Core package** (`packages/core/src/pdf/`): Uses `pdfimages -png` (poppler) to extract embedded raster images directly from scanned PDFs (5-10x faster). Falls back to `pdftoppm -png` for vector PDFs or when `pdfimages`/`pdfinfo` aren't available.
- **Web app** (`apps/web/src/lib/pdf-split.ts`): Uses `unpdf` (pdfjs-dist + `@napi-rs/canvas`) with the same extract-first strategy. Import `pdfjs-dist/legacy/build/pdf.mjs` — the default build crashes on Node. `canvasImport` must be supplied explicitly to `renderPageAsImage`.

## Supported file types

- Images: PNG, JPG, JPEG, TIFF, TIF, BMP, WebP
- Documents: PDF (split into per-page PNGs before OCR)

## Package config

- Strict `exports` field in `package.json` with `import` and `types` entries:

```json
"exports": {
  ".": {
    "import": "./dist/index.js",
    "types": "./dist/index.d.ts"
  }
}
```

## Modules the pipeline imports must not pull in auth

`note-set-ready.ts` and everything it imports (`ingest-grouping.ts`,
`note-set-duplicates.ts`, `batch-notify.ts`, …) run on workers and load in the
DB tests. A static `import` of `@/lib/auth` or `@/lib/org-plan` (which imports
auth) there drags the WorkOS/Next session layer in, and vitest dies with
`Cannot find module '…/next/cache'` from `@workos-inc/authkit-nextjs`. Do what
`batch-notify.ts` and `placeUnsortedPages` do: `await import("@/lib/org-plan")`
inside the function that needs it. That counts for a module that reaches it too:
`edition-split.ts` loads `note-set-split.ts` only when an edition is about to
move, inside its `try`. Loaded on every run, it broke 8 `ingest-queue` tests with
nothing to split (2026-12-23). The same goes for `@/lib/ingest-kick` from
a module the ready-check imports (a cycle): import it lazily, as
`note-set-merge.ts` and `ingest-grouping.ts` do.

## Heavy work never runs on the web machine

A server action or route in `apps/web` runs on the small `web` machine. It may write rows and do one light sharp edit, never OCR, a vision call, orient/clean or Phase 2, not even as an un-awaited promise (that still runs there). Send pages to the queue (`kickProcessing`) and Phase 2 to a worker (`kickReadyCheck`); never call `checkNoteSetReady`, `startNoteSetPipeline`, `processAndStore` or `executeExtractStage` from web code. A poke can get lost on its way to a worker, so never let work depend on one: write the state to the database first, so that an idle worker can find it (`lib/waiting-sets.ts`, wired as `startWaiting` in `worker-tick.ts`) and the recovery sweep is only the last resort. To read pages again in a special way, set `files.rerun_mode` with `queuePagesForRerun` (`lib/rerun-pages.ts`) and teach `processClaimedFile` (`lib/ingest-queue.ts`) the mode. docs/spec.md *Fast requests on the web machine* has the rule and the 2026-11-13 incident.

## Database schema changes

When modifying `apps/web/src/db/schema.ts`, **always** update both:

1. **`apps/web/src/db/schema.ts`** — the Drizzle schema definition
2. **`apps/web/src/instrumentation.ts`** — idempotent boot-time migration

The `register()` function in `instrumentation.ts` runs on every app startup and uses `IF NOT EXISTS` guards to add new columns, tables, and enum values. This is the **only** migration mechanism that runs automatically — `drizzle-kit generate` creates SQL files for reference but they are not executed at runtime. Every schema change must have a corresponding idempotent block in `instrumentation.ts` or it will fail in production.

### Hand-written reference SQL is fine

`drizzle/0008_*.sql`, `0009_*.sql` and `0010_batch_ingest.sql` were written by
hand and are not in `meta/_journal.json`. That works because nothing runs them
in prod and the test harness applies every `drizzle/*.sql` file by glob. For a
small additive change, writing the next numbered file by hand avoids the
catch-up problem below entirely.

**A backfill for a new column** goes in `instrumentation.ts` only, inside the
`IF NOT EXISTS (... column ...)` block that adds the column, so it runs once
(`typed_fields`, 2026-12-11). The `drizzle/*.sql` file just adds the column: some
old columns (`note_sets.composer`) are in no drizzle file, so a backfill there
that reads one fails the whole test setup with "column does not exist". To test
the backfill: seed rows, drop the column, call `syncSchema(db)`
(`typed-metadata.db.test.ts`).

**Removing a column takes two releases.** Stop reading and writing it first
(remove it from `db/schema.ts`, so drizzle no longer selects it) and leave the
column in the database. A deploy rolls machine by machine, and `syncSchema`
runs at each boot: a `DROP COLUMN` there would break the old web and worker
machines that still select it. Drop it in a later PR (`DROP COLUMN IF EXISTS`
in `instrumentation.ts`). Done this way for `note_sets.approved_at` /
`approved_by`, 2026-12-14.

Some tables exist only in `syncSchema()`, never in a `drizzle/*.sql` file
(`external_sessions`, `stage_timings`; `grep -l <table> apps/web/drizzle/*.sql`
to check). A column on one of those goes in `instrumentation.ts` only: a
migration file would run before the table exists and fail with `42P01`, which
the harness does not tolerate. Also add a new table to `resetDb()`'s
`TRUNCATE` in `src/test/db.ts` when a DB test writes it.

### A seeded blob URL decides which storage is read

`detectModeFromUrl` takes only `local:///...` as local; any other URL means S3. A DB test that sets
`cleanedBlobUrl: "/blob/x"` and then reads a blob gets nothing, with no error where the reader treats a
missing blob as "not read" (`readBarFacts`, 2026-12-19). Use `"local:///x"`.

### A mocked portal call that never answers hangs every later DB test

`lib/external/mutex.ts` holds one `browser` lock per process, and the portal sink's calls
(`readPortal`, `ingest`) run inside it. A test that mocks one with a promise that never
resolves keeps the lock, so every later test in the file that waits for it (`acquire`)
times out at 30 s with no hint of why (seen 2026-12-04, `sync-check.db.test.ts`). Keep the
resolver, answer at the end of the test, and wait for the background run to write its
result (`vi.waitFor`) before the test ends.

### A DB test that queues a sync: do not assert `queued`

`queueSyncs` callers kick the sync queue, which drains in the test process and runs the
mocked sink at once. A mocked `ingest` that returns nothing makes the set `failed` a few
ms later (a logged `TypeError ... 'externalId'` in the test output is that run, not your
test). So right after queueing, a set may be `queued`, `running` or already `failed`.
Assert what queueing wrote and nothing changes: `externalIngestQueuedAt` is set,
`readSyncRequest(row.externalSyncRequest)` holds the request (`bulk-sync.db.test.ts`,
2026-12-04).

### An upsert's `setWhere` must name the table

In `onConflictDoUpdate({ setWhere })` drizzle writes a column as a bare name, and Postgres
then cannot tell the stored row from `excluded` ("column reference is ambiguous"). Write
the stored row's column in full in raw `sql`: `"external_bulk_syncs"."run"->>'state'`
(`startBulkCheck` in `lib/external/bulk-sync.ts`, 2026-12-04).

### Work a member started is stored, not held by a request

A step that needs a person's answer later (the check before a Styreportalen upload) is
stored and run by the server, so leaving the page loses nothing (owner rule, 2026-12-04).
One set: a JSON column on the set (`sync-check.ts`). A question that spans sets: its own
row (`bulk-sync.ts`, one per org). Both follow the same shape: a run id, every write
conditional on that id and the state, a stale limit read at read time (no heartbeat), and
a pure model in `app/_components/*-model.ts` that the routes, pages and tests share.

### `drizzle-kit generate` emits a catch-up migration — trim it

Because real schema evolution happens in `instrumentation.ts`, the drizzle
`meta/` snapshots lag far behind the live schema. So `drizzle-kit generate`
does **not** produce just your change: it diffs the whole drifted gap and emits
every increment since the last snapshot (org_id, the credit arrays, the claim
columns, external sync, …) on top of it.

That is not merely noisy — it **breaks the test suite**. The DB harness
(`src/test/pg-global-setup.ts`) applies the committed `drizzle/*.sql` files
before `syncSchema()`, tolerating only "already exists" error codes. A
catch-up statement like `ALTER TABLE note_sets ALTER COLUMN arranger SET DATA
TYPE text[]` fails with `42804` (*cannot be cast automatically*) and takes down
the whole run, including tests that have nothing to do with your change.

So after generating: **hand-trim the new `.sql` down to your change alone** and
keep the regenerated `meta/` snapshot. `syncSchema()` already covers every
increment the trimmed file drops (it has the `USING` clause that migration
lacked), so a fresh test DB still ends up correct — and the next `generate`
starts from an up-to-date snapshot instead of re-emitting the backlog.
## Note set status is derived, voice_summary is maintained

A set's stage (`lib/note-set-status.ts`, `noteSetStatus()`) is computed on read from
persisted facts; there is no status column to update, so never add one. Two facts feed
it that code has to keep fresh:

- **`note_sets.voice_summary`** is the stored gist of the live voice validation. Any
  server action that changes which pages count under which voice (assign, unassign,
  reset, expected instruments, cover, ignore/unignore, duplicate changes, delete)
  must end with `await refreshVoiceSummary(noteSetId)` (`lib/voice-summary.ts`), or
  the home page keeps showing the old "Mangler stemmer" / "Klar til godkjenning".
  A path that re-runs the pipeline is covered: `run-analyze.ts` refreshes before
  flipping `pipeline_status` to `done`.
- **`approved_at`** is a stamp, not a flag. Do not clear it when pages arrive; the
  status compares it with `pages_added_at` and the newest page's `created_at`
  (`approvalIsCurrent`). Anything that adds pages only needs to stamp
  `pages_added_at` (sorting and merges already do) or create rows with a fresh
  `created_at` (uploads already do).

See `docs/spec.md`, *Note set status*.

## Phase 2 works on a draft

Since December 2026 dedupe, analyze and voice dedupe write no row of `files` or
`note_sets` while they run. They change a `SetDraft` in memory (`lib/set-draft.ts`), and
`commitDraft` (`lib/commit-draft.ts`) stores it once, at the end, so a member can review
the set while it is analyzed again. When you change a stage:

- **Read and write `draft.pages`, never the tables.** A query on `files` inside a run sees
  the last result, not this run's. A new column that a stage sets goes into
  `DRAFT_COLUMNS`, into `clearAutomaticValues` when a new run must start without it, and
  into `mergePage` (`lib/set-draft-merge.ts`).
- **Say what happens when a person changed the value during the run.** The default is that
  the person wins. The rules are pure, with one test per rule in `set-draft-merge.test.ts`.
- **A person's choice that must survive a re-run needs its own column.** "Bruk denne" was
  only a duplicate link before, so each re-run lost it. It is `files.version_picked_at` now.
- **Do not move `files.updated_at` for a value that is not the image.** It is the version in
  the image's address: moving it makes every open lightbox load all its images again.
- **Code that asks "is there a result to show" reads `note_sets.analyzed_at`**, not
  `pipeline_status`. The status says only what the machines are doing now.
- **Stop a run with `queueAnalysis` or `dropLastRun`.** Both delete the run's stage rows, and
  `commitDraft` stores nothing when its own row is gone. No signal has to reach the
  machine that runs it.

## A voice counts only on an instrument page, and duplicate links do not survive a re-run

Two facts about Phase 2 that caused a production bug (2026-11-11, `lib/voice-unassigned.ts`):

- **`files.assigned_instrument` is read whatever the page's category** by key consensus,
  the piece split, voice dedupe and `augmentExpectedWithScans` in `run-analyze.ts`, while
  the set's page shows a voice row only for `page_category = 'instrument'`. So never store
  a voice on a page whose category a person set to something else (cover, overview, or
  empty after `unassignVoicePage`): `categoryRulesOutVoice` is the check, and
  `persistAnalyzeResults` uses it. A voice stored there is invisible to the director but
  can hide a newer scan as its duplicate and make the voice show as missing.
- **Every run clears the duplicate links on its draft before `run-dedupe.ts` compares
  the pages** (`clearAutomaticValues` in `set-draft.ts`; the stored rows keep theirs until
  the run is done, see *Phase 2 works on a draft*). The dedupe sort therefore cannot know which copies were a page's older versions. A rule that needs "was
  already there" has to use time, and `lib/later-scan.ts` is the one place for it: a mark
  a person put on the page has a stamp (`markedAtMs`: `files.rescan_requested_at` for
  "Trenger ny skann", `files.voice_unassigned_at` for off its voice), and each copy's
  `created_at` is compared with it. The reset keeps the links of the copies that were
  there (`keptVersionIds`, the one kind of link it leaves, and such a copy sits the dedupe
  stage and voice dedupe out), and the groups are re-rooted after each of the two passes
  ran (`settleMarkedPages`, called in `run-dedupe.ts` and in `runVoiceDedupe`; the page
  that lost then hands over through `handOverPlace` in `lib/hand-over.ts`). A rule about
  which copy of a page is in use has to be applied in both passes: the rescan rule was
  first only in `run-dedupe.ts`, so a new scan that only voice dedupe matched was hidden
  behind the flagged page (fixed 2026-11-11). A new mark of this kind goes into `markedAtMs`, not into the
  sort in `run-dedupe.ts` and not into a second module. Never read `duplicate_of_id` in
  the dedupe sort: the `olderOfFlagged` tier did, so on every real re-run a flagged page
  became the duplicate of its own older version (fixed 2026-11-11).
- **Anything `run-dedupe.ts` or voice dedupe does to a pair, it does again on every re-run**, because the
  pair is found again after the reset. The hand-over (a replaced page gives the new scan
  its `sort_order` and hand-set voice and category) overwrote what a person set on the new
  scan since (fixed 2026-11-11). It now happens once: the old page keeps the new scan's id
  in `files.handed_over_to_id`, cleared when the old page is back in use (`promoteVersion`,
  and `forgetHandOvers` after voice dedupe for pages the run left in use; both passes hand
  over through `handOverPlace` in `lib/hand-over.ts`). A new step that copies values between a page's
  versions needs the same kind of memory, and a test that edits the winner and re-runs
  twice (`run-dedupe.db.test.ts`, "a page that already handed its place to a new scan").
- **The dedupe stage matches fewer rescans than it looks**: within 5 dHash bits (10 with
  near-identical text). Voice dedupe matches the rest, up to 15 bits, but only between
  pages that have a voice. A rule that hangs on "the same page" and is tested only with
  identical copies misses the common rescan. Test both kinds.

## Logging and operational alerting

Two logging systems, and they are not interchangeable — see `docs/spec.md`
(*Operational alerting*) for the rules.

- **`@notegruva/log`** — the alerting path. Take an area-stamped logger once at module
  scope (`const log = logger("ingest")`) and call `log.error(msg, err, { ids })`. The
  area must be a lowercase slug; the package throws at module load otherwise. Console
  always; `warn`/`error` additionally become Sentry events when `SENTRY_DSN` is set,
  lower levels become breadcrumbs. Add a vendor by writing a `LogSink` — never import a
  vendor inside `packages/log`, the Sentry sink takes a structural `SentryLike`.
- **`pipelineLog` / `pipelineTimed`** (`apps/web/src/lib/pipeline-log.ts`) — the per-run
  diagnostic trail, stdout-only, read via `fly logs` and the dev API. Leave it alone.

Only **top-level catches** — the ones that decide a page or a run is lost — go through
the logger. Routing an inner stage that re-throws too turns one failure into several
alerts. Context is ids and counts only: no scans, no OCR text, no user identity — these
events leave the building through a vendor.

`SENTRY_DSN` is a production Fly secret (`fly secrets set SENTRY_DSN=...`) and is
deliberately absent from `scripts/env-pull.sh`'s `KEYS`, so a dev machine can never
report into the operator's alerting. To exercise the path locally, put your own
throwaway DSN in `.env.local`.

We are on the **vanilla `@sentry/node` SDK, not `@sentry/nextjs`** — the init is by hand
in `apps/web/src/lib/log.ts`, called from `server.ts` and `instrumentation.ts`. So in
Sentry's onboarding wizard answer "Nope, Vanilla" to *Do you use a framework?* and
ignore the install snippet it then shows; the DSN is the only thing needed from it.
Installing `@sentry/nextjs` later would duplicate the init and pull in build-time config
(client bundle, source-map upload) this setup deliberately does without.

**Request bodies reach Sentry.** `@sentry/node`'s http integration attaches incoming
request bodies up to 10 KB to an error event by default (`maxIncomingRequestBodySize:
"medium"`). A route whose body holds a secret (the Styreportalen password login) must be
stripped in the `beforeSend` in `lib/log.ts`; it matches on the URL (`/api/external/login`).

The Sentry project has **Error monitoring only** — Tracing, Profiling, Logging and
Application Metrics are all off, because nothing feeds them: no `tracesSampleRate` is
set, `@sentry/profiling-node` is not installed, and pipeline timings already live in
Postgres (`stage_timings`). Turning any of them on in the Sentry UI alone changes
nothing; it needs code, and it spends the free plan's quota.

### Proving it works

Nothing in the build proves an event actually lands — a wrong DSN, a dropped
secret or a blocked egress all look identical to "a quiet night". After a deploy,
force one on purpose and go look:

- **app** — a page that fails in the drain (area `ingest`), or the boot line
  `[sentry] reporting enabled (environment=…, group=…)` in `fly logs`, which
  proves only that the DSN was read.
- **Worker** — `wrangler tail` while sending a message with
  `validate-email-ingest` against a wrong `INGEST_URL`; area `email-worker`.

**The Sentry MCP cannot see this project (checked 2026-09-01).** It is connected
to the `stottemedlem` org only, while Notegruva's project lives in a different
org — DSN org id `o4512010125049856`, EU region. So `search_issues` will not
find these events, and **an empty result is NOT evidence that nothing was
reported**. Confirm which case you are in with
`find_projects(organizationSlug: "stottemedlem", query: "notegruva")` — empty
means a different org, not a missing project.

The fix is the connection URL, not a second connector: Sentry's MCP is
`https://mcp.sentry.dev/mcp` (account-level — `find_organizations` lists every
org the account belongs to), `/mcp/{org}` (that org only) or
`/mcp/{org}/{project}`. A connection that returns exactly one org is scoped to
it. Only the user can re-authorize it. Until then, read the Sentry dashboard.

`release` is set from `FLY_IMAGE_REF`'s tag (`deployment-01J…`), **not a git SHA** — so
Sentry's GitHub integration ("suspect commits") cannot match a release to a commit.
Switch `release` in `apps/web/src/lib/log.ts` to a git SHA (a Docker build arg) before
linking the repository, or the link is decorative.

## Build

- `tsc` per package, output to `dist/` from `src/`
- `npx tsx <file>` for dev execution (no build step needed)
- `pnpm -r build` to compile all packages

## Build verification before handing back

Whenever a turn touches backend code (anything under `packages/` or `apps/web/src/`), end the turn by running:

```sh
rm -rf apps/web/.next && pnpm -r build
```

The Next.js build cache can hold stale output that masks broken imports or TS errors in a fresh install — clearing `.next` before `pnpm -r build` forces both core and web to type-check and link from scratch. Run this once when the work is complete and you are about to wait for user input; do not skip it for "small" backend edits.

**Unless a dev server from this worktree holds port 3000.** Check first:
`lsof -nP -iTCP:3000 -sTCP:LISTEN` and the listener's cwd
(`lsof -p <pid> | awk '$4=="cwd"'`). Next 16 `next dev` keeps its output and
lock in `apps/web/.next/dev`, so the `rm -rf` above kills the user's running
app under them, and the `dev-env` skill says not to. Run `pnpm -r build` on
its own instead: the build writes next to `.next/dev`, not into it, and both
have run side by side without conflict (2026-10-16).
