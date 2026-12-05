# Plan: Provider-swappable abstractions for image / OCR / VLM

## Context

Today every image-touching capability lives tangled inside `packages/core`: `sharp`
is imported directly in ~19 files, the OCR engines (`ocr/paddle.ts`, `ocr/tesseract.ts`)
are selected by module-private logic, and the VLM is hardcoded to Anthropic +
`claude-haiku-4-5` in `ocr/claude-vision.ts`. There is no seam to try a different
provider or technique for any stage — to test OpenAI/Gemini for the vision tasks, or a
different OCR engine, you'd edit core internals.

We want to move toward a world where each *action performed on an image* sits behind a
stable interface with interchangeable implementations, so we can A/B providers and
techniques. The **near-term driver is swapping VLM providers** (the vision tasks:
cover OCR, rehearsal-mark detection, clef hints). The cross-language HTTP-proxied OCR
goal is explicitly a **later** phase — this plan lands the in-process abstraction and
package boundaries that make that follow-up a drop-in remote provider, with **no
behavior change** in this effort.

Decisions locked with the user:
- **Scope**: in-process abstraction first; HTTP proxy deferred to a clean follow-up.
- **Packages**: split into `@notegruva/image`, `@notegruva/ocr`, `@notegruva/vlm`;
  pipeline stages + sheet-music-specific logic (orient/clean/split) stay in core.
- **Active target**: other VLMs — so the VLM interface is shaped most carefully.

## End-state architecture

New dependency direction (acyclic — verified against current imports):

```
@notegruva/image   (leaf: sharp primitives + pure-pixel algorithms, no internal deps)
      ▲      ▲
@notegruva/ocr   @notegruva/vlm     (both → image)
      ▲      ▲      ▲
@notegruva/core  →  also → @notegruva/parser
      ▲
   apps/web , packages/cli   (continue importing from @notegruva/core — core stays the facade)
```

Why orient/clean/split stay in core: they are sheet-music-specific *orchestrations*
(staff counting, deskew, voice splitting) that *consume* the generic primitives. The
user asked to lift the **generic image-manipulation** out, not the domain stages.

`@notegruva/core` continues to re-export everything the web app/CLI use today, so the
CLAUDE.md rule "new client code imports from `@notegruva/core`" still holds. Core also
re-exports each package's provider registry so clients configure providers through core.

## Interface contracts

### `@notegruva/image` — `ImageOps` (hides sharp) + pure helpers
A provider interface for the handful of raster ops the codebase actually needs, plus
the dependency-free pixel algorithms moved verbatim.

```ts
interface ImageOps {                       // default impl: SharpImageOps
  metadata(buf): Promise<{ width: number; height: number }>
  resize(buf, opts): Promise<Buffer>
  rotate(buf, deg): Promise<Buffer>
  grayscaleRaw(buf, w?, h?): Promise<{ data: Uint8Array; width: number; height: number }>
  toPng(buf): Promise<Buffer>; toJpeg(buf, q): Promise<Buffer>; toWebp(buf, w): Promise<Buffer>
  stats(buf): Promise<{ stdev: number }>
  composite(buf, overlays): Promise<Buffer>
}
getImageOps(): ImageOps            // registry default; registerImageOps() to swap
```
Moved here (no logic change): `image/dhash.ts`, `preview/index.ts`,
`ocr/template-match.ts`, `clean/pixels.ts` (projectionProfile, sobelEnergy,
textGravity, rotateGray, stats helpers), `clean/detect-photos.ts`. These keep their
current function signatures; internally they route sharp calls through `getImageOps()`.

### `@notegruva/ocr` — `OcrProvider`
```ts
interface OcrLineRaw { text: string; mean: number; box?: number[][] }   // was PaddleLine
interface OcrProvider {
  name: string
  available(): Promise<boolean>
  detect(input: Buffer): Promise<OcrLineRaw[]>
  recognize(input: Buffer): Promise<string>     // detect(...).text joined
}
getOcrProvider(): Promise<OcrProvider>          // env OCR_PROVIDER selects; default registry
registerOcrProvider(name, factory)
```
Implementations moved here: `PaddleOcrProvider` (current v5→v4 failover from
`ocr/paddle.ts`, incl. the OCR_CONCURRENCY gate), `TesseractOcrProvider`
(`ocr/tesseract.ts`). `ocr/clef-detect.ts` (symbol/clef template detection) moves here
too as `detectMusicalSymbols` — it is "reading symbols off the page". The existing
`detectWithPaddle`/`recognizeWithPaddle`/`detectWithTesseract` names are kept as thin
wrappers over the registry so orient/extract/split call sites change minimally.

### `@notegruva/vlm` — `VlmProvider` (the active seam)
Provider-generic transcription; the **sheet-music prompts stay in core** (the caller
owns *what we ask*, the package owns *which model answers*).
```ts
interface VlmRequest { image: Buffer; prompt: string; maxTokens?: number }
interface VlmProvider {
  name: string
  available(): boolean                          // e.g. API key present
  transcribe(req: VlmRequest): Promise<string | null>
}
getVlmProvider(): VlmProvider                   // env VLM_PROVIDER (anthropic|openai|…)
registerVlmProvider(name, factory)
```
- `AnthropicVlmProvider` = the current Anthropic client + `downscaleForVision`
  (routed through `@notegruva/image`) + model id, extracted from `claude-vision.ts`.
- `OpenAiVlmProvider` added as a **skeleton** implementing the same interface (proves
  swappability; wired behind `VLM_PROVIDER=openai`, guarded by `available()`).
- The two domain functions `detectWithVision` (cover OCR w/ symbol tokens) and
  `detectRehearsalMarksWithVision` (JSON-array extraction) **stay in core** — they keep
  their prompts (`SYSTEM_PROMPT`, `REHEARSAL_PROMPT`) and result parsing, but call
  `getVlmProvider().transcribe(...)` instead of constructing Anthropic directly. This
  is what lets a different VLM answer the same task unchanged.

### Pipeline stage seam
Stage executors gain an *optional* injected provider, defaulting to the registry so
existing callers and behavior are untouched:
```ts
interface ExtractStageInput { /* …existing… */ ocr?: OcrProvider; vlm?: VlmProvider }
```
Used for tests and future per-run provider overrides; `process-file.ts` etc. pass nothing.

## Phased implementation (each phase builds & tests green independently)

**Phase 0 — Scaffolding.** Create `packages/image`, `packages/ocr`, `packages/vlm`
(package.json, tsconfig extending `tsconfig.base.json`, ESM, `exports` maps mirroring
core's style). Register in `pnpm-workspace.yaml` (already globs `packages/*`) and
ensure `turbo.json` build graph picks them up. Empty index + a placeholder test.

**Phase 1 — `@notegruva/image`.** Move dhash, preview, template-match, pixels,
detect-photos. Define `ImageOps` + `SharpImageOps` + `getImageOps`/`registerImageOps`.
Update the moved modules to route sharp through the ops object. In core, replace
`image/`, `preview/`, `clean/pixels.ts`, `ocr/template-match.ts`,
`clean/detect-photos.ts` with re-export shims from `@notegruva/image` (so the ~12
importers — orient/*, clean/*, extract-stage, split — keep working). Add `sharp` dep to
image package; it stays a dep of core transitively. Run `pnpm -r build` + `pnpm test`.

**Phase 2 — `@notegruva/ocr`.** Move paddle.ts, tesseract.ts, clef-detect.ts; add
`OcrProvider` registry + env selection; keep `detectWithPaddle`/`detectWithTesseract`/
`detectMusicalSymbols` wrapper exports. Core `ocr/` re-exports from `@notegruva/ocr`.
Update call sites that import from `../ocr/paddle.js` etc. (orient/index.ts,
extract-stage.ts, split/index.ts) to import from the package (or keep core shim).
Representative files: `packages/core/src/orient/index.ts`,
`packages/core/src/pipeline/stages/extract-stage.ts`, `packages/core/src/split/index.ts`.

**Phase 3 — `@notegruva/vlm` (the payoff).** Extract the Anthropic client + downscale
into `AnthropicVlmProvider`; add registry + `VLM_PROVIDER` env + `OpenAiVlmProvider`
skeleton. Rewrite core's `detectWithVision` and `detectRehearsalMarksWithVision`
(relocate to e.g. `packages/core/src/vlm-tasks/`) to call `getVlmProvider()`. Callers:
`extract-stage.ts` (`detectWithVision`), `orient/rehearsal-marks.ts`
(`detectRehearsalMarksWithVision`). Add a unit test that registers a fake VlmProvider
and asserts both tasks route through it — this is the swappability proof.

**Phase 4 — Stage provider seam + docs.** Add optional `ocr?`/`vlm?` to the relevant
stage input types, defaulting to the registry. Update `docs/spec.md` (package
architecture diagram, "What lives where" table, "OCR strategy", "Image processing"
sections) and CLAUDE.md project-structure + the `backend` skill to describe the new
packages and provider registries. Add a short "Swapping a provider" note.

**Phase 5 — Tidy.** Audit core re-export shims: keep the ones the web app/CLI rely on
(facade contract), delete purely-internal ones. Confirm `apps/web` and `packages/cli`
still import only from `@notegruva/core` / `@notegruva/parser`.

## Conventions
- Match existing style: factory-returned provider objects + module registry with env
  selection (mirrors today's `OcrEngine getEngine()` and the web app's `BlobStorage`
  `getStorage()` factory). TS strict, ESM `.js` import suffixes, never `any`.
- No behavior change anywhere in Phases 0–3: defaults reproduce today's exact path
  (Paddle v5→v4, Anthropic haiku). New providers are opt-in via env, guarded by
  `available()`.
- Prompts and result-parsing for sheet-music tasks stay in core; packages stay
  domain-agnostic and reusable.

## Risks / watch-outs
- **Import churn**: ~19 sharp sites + several `../ocr/*` imports. Mitigated by keeping
  core re-export shims so call sites compile unchanged; tighten in Phase 5.
- **Bundle weight**: core deliberately does *not* re-export stage executors from its
  root (avoids pulling paddle/sharp). Preserve that — packages keep their own subpath
  exports; don't collapse them into one barrel.
- **Cyclic deps**: avoided by keeping orient/clean/split in core (they depend on ocr +
  vlm; ocr/vlm depend only on image). Do not move staff-count/final-barline into ocr.
- **Templates asset copy**: `ocr/clef-detect` loads PNG templates via the build's
  `cp -r src/ocr/templates dist/...` step — move that copy step into the ocr package's
  build script.

## Verification
- `pnpm -r build` clean after every phase; `pnpm test` (vitest in core/parser, plus new
  per-package tests) green. Key existing suites that exercise the seams: `orient.pixel.test.ts`,
  `extract-stage.pixel.test.ts`, `clean.pixel.test.ts`, `split.pixel.test.ts`, `detect-photos.test.ts`,
  `paddle.pixel.test.ts`, `claude-vision.test.ts`.
- Phase 3 swappability test: register a fake `VlmProvider`, run `detectWithVision` and
  `detectRehearsalMarksWithVision`, assert they hit the fake and parse its output.
- End-to-end smoke via CLI on a fixture: `npx tsx packages/cli/src/index.ts <scan-cmd>`
  on a `data/inbox/` image — confirm orient→clean→extract still yields identical OCR +
  classification to pre-refactor (no behavior change).
- Run the web app and process one note set; confirm pages classify identically and the
  rehearsal-mark "kan mangle sider" warning still fires (the VLM path).
- Manual provider-swap check: set `VLM_PROVIDER=openai` with the skeleton + a key and
  confirm the call is routed there (or cleanly degrades when `available()` is false).
