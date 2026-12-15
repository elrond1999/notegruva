# Delta: Model vendors get text only

The text to add, change or remove in the two source-of-truth documents. One
entry per section touched. Name the section by its heading. Write the text as it
will stand in the document.

`docs/use-cases.md` is not touched: it names no model call and no "Kjør AI OCR".

## docs/spec/organizations.md

### Added: "Model vendors get text, never a page", right before "AI is opt-in per organization"

### Model vendors get text, never a page

Sheet music is licensed. No page image goes to an AI model vendor: not a full
page, a band, a crop or a masked copy. This holds for every org, with or without
the `ai` feature flag, and it has no setting.

What may go to a vendor is **text outside the music**: the words OCR read
outside the music regions (title, credits, part names, headings). Words inside
the music regions, where lyrics stand, stay on our machines. Whether an org's
text goes at all is the org's choice (*AI is opt-in per organization*).

A task that must see the page runs on a model on our own machines, like the
music reader (*Music reading is opt-in per organization*), or not at all. No
such model is installed, so nothing reads a page with a vision model today: OCR
is Paddle and Tesseract, clefs and key signatures come from template matching,
and rehearsal marks come from the local detector.

**How it is enforced.** `packages/vlm` holds no provider that calls a vendor. A
`VlmProvider` is a model on our own machines, and the vision tasks in
`packages/core/src/vlm-tasks/` call nothing else. One file may import a vendor
SDK, the analyze stage, for its text call.
`packages/vlm/src/vendor-sdk-imports.test.ts` lists it and fails when any other
file under `packages/`, `apps/` or `scripts/` imports a vendor SDK or names a
vendor's API host, when another package depends on one, or when the analyze
stage holds an image payload. CI runs it on every run of `ci.yml`, whatever
packages the change touches.

### Changed: AI is opt-in per organization

Was:

> Sheet music is licensed, so an org's pages and OCR text go to an AI model vendor only when the org has opted in.

Becomes:

> An org's text (see *Model vendors get text, never a page*) goes to an AI model vendor only when the org has opted in.

Was:

> True would send every org's pages to the vendor without their consent, and nothing in the code stops it.

Becomes:

> True would send every org's text to the vendor without their consent, and nothing in the code stops it.

Was:

> **What the flag gates.** All three model calls: `ocr-vision` and `rehearsal-marks` (the page image, `packages/core/src/vlm-tasks/`) and `analyze-metadata` (OCR text, the analyze stage). Without the flag the pipeline runs as it does with no provider configured: OCR is Paddle and Tesseract only, rehearsal marks come from the local detector only, and the title and credits come from the heuristic.

Becomes:

> **What the flag gates.** The one vendor call: `analyze-metadata` (the header lines of the cover and overview pages, in the analyze stage). Without the flag the title and credits come from the heuristic.

Was:

> **Where the web app opens a scope:** each claimed page in `drainQueue` (which covers the re-extract and "Kjør AI OCR" re-runs, read on the workers) and `runAnalyze`. `rerunVisionOcr` returns at once for an org without the flag, so it queues nothing.

Becomes:

> **Where the web app opens a scope:** `runAnalyze`, and each claimed page in `drainQueue`. No model call runs on a claimed page today; the scope stays so that a vision task on a local model is covered the day one exists.

## docs/spec/ocr-and-images.md

### Changed: Engine hierarchy

Was:

> 4. **Vision (VLM) API** — fallback for musical symbol detection (clefs, key signatures) when template matching confidence is low, and the OCR pass on photo-masked covers. Routed through `@notegruva/vlm` (default Anthropic `claude-haiku-5-5` at effort `low`); not used for general text OCR.

Becomes:

> 4. **Vision model (none installed)**: the slot for a model on our own machines (`@notegruva/vlm`), as a fallback for musical symbol detection (clefs, key signatures) when template matching confidence is low, and for the OCR pass on photo-masked covers. A page never goes to a model vendor (`organizations.md`, *Model vendors get text, never a page*), so with no local model the engines above do all the reading.

## docs/spec/processing-pipeline.md

### Changed: Clean (the `rehearsalMarks` signal under *Structural completeness signals*)

Was:

> The VLM path (`detectRehearsalMarksWithVision` in `packages/core/src/vlm-tasks/`) survives as a **fallback**, called only when the local pass finds zero letters or errors (e.g. an unfamiliar publisher framing):

Becomes:

> The VLM path (`detectRehearsalMarksWithVision` in `packages/core/src/vlm-tasks/`) survives as a **fallback** for a vision model on our own machines, called only when the local pass finds zero letters or errors (e.g. an unfamiliar publisher framing). None is installed, so today such a page's letters are unknown (`marks: null`) when the local pass errors and empty when it finds none.

### Removed: Clean (the `rehearsalMarks` signal)

The rest of that sentence and the three after it, from "pages above the
Anthropic API's per-image pixel budget" up to and including "the resulting 429s
were silently swallowed as `[]`." They describe banding, the Haiku versions and
the rate limit of the vendor call, which no longer exists. The sentence that
starts "The result type distinguishes **absence from failure**" stays. In the
last sentence of the bullet, "at most one `rehearsal.vlm` fallback row" stays
true for a local model and is left as it is.

### Changed: Extract (*Vision OCR on photo-masked covers*)

Was:

> When photo masking fires on a cover page, Claude Vision is called for the OCR pass instead of being a thin-text fallback.

Becomes:

> When photo masking fires on a cover page, a vision model on our own machines, when one is installed, does the OCR pass instead of being a thin-text fallback. None is installed, so today Paddle reads the masked cover.

### Changed: Extract (*Symbol detection*)

Was:

> Template matching for clefs and key signatures, with Claude Vision API fallback when template confidence is low.

Becomes:

> Template matching for clefs and key signatures. A vision model on our own machines, when one is installed, is the fallback when template confidence is low.

### Changed: Deploys and shutdown (the *Re-extract* bullet)

Was:

> - **Re-extract** ("Kjør på nytt → OCR + Analyse", "Kjør AI OCR").

Becomes:

> - **Re-extract** ("Kjør på nytt → OCR + Analyse").

### Removed: Re-run entry points

The sentence that starts `"Kjør AI OCR" in the lightbox (`rerunVisionOcr`) does
the same with `rerun_mode = 'vision'`` goes, and in the next sentence the clause
"after an AI OCR read the page is `done` later than the last run, so Phase 2
runs again with the new reading (the old action stored the reading and analysed
nothing)". The last sentence of the paragraph, which starts "The AI OCR
re-run leaves the set's `pipeline_status` alone", goes too. The button and the
`vision` re-run mode are removed.

### Left as it is: Fast requests on the web machine

The sentence that says "Kjør AI OCR" once read its page inside the request is
history of why the rule exists. It stays.

## docs/spec/batch-ingestion.md

### Changed: Suggestions (the measurement of 2026-11-17)

Was:

> comparing them with a vision model is the next step if that share matters.

Becomes:

> comparing them with a vision model on our own machines is the next step if that share matters.

## docs/spec/architecture.md

### Changed: Package architecture (the package list)

Was:

> packages/vlm          Vision-language model providers behind VlmProvider registry (Anthropic, Gemini, OpenAI skeleton)

Becomes:

> packages/vlm          The VlmProvider registry for vision models on our own machines (none installed), and the ambient AI policy

### Changed: Swapping a provider

Was:

> - **VLM**: `getVlmProvider()` selects via `VLM_PROVIDER` (default `anthropic`; `gemini` is validated on the rehearsal-mark eval; `openai` is a skeleton); `registerVlmProvider(name, factory)`.

Becomes:

> - **VLM**: `getVlmProvider()` selects via `VLM_PROVIDER` (no default: nothing is registered until a model on our own machines is installed); `registerVlmProvider(name, factory)`. A provider never calls a model vendor (`organizations.md`, *Model vendors get text, never a page*).

Was:

> To try a different VLM for the vision tasks, implement a `VlmProvider`

Becomes:

> To add a vision model, run it on our own machines, then implement a `VlmProvider`

### Removed: Swapping a provider

The paragraph that starts "**Gemini provider** (`VLM_PROVIDER=gemini`,
`packages/vlm/src/gemini.ts`)". The provider is removed.

## docs/spec/operations.md

### Changed: Environment variables

Was:

> | `VLM_PROVIDER` | `anthropic` | Selects the `@notegruva/vlm` provider for vision tasks (`anthropic` \| `gemini` \| `openai` skeleton). Unknown values fall back to Anthropic. |

Becomes:

> | `VLM_PROVIDER` | (none) | Selects the `@notegruva/vlm` provider for vision tasks: a model on our own machines. None is registered, so unset or unknown means no vision model. |

### Removed: Environment variables

The rows `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_MEDIA_RESOLUTION` and
`REHEARSAL_VLM_MIN_GAP_MS`. They configured the vendor image calls.
