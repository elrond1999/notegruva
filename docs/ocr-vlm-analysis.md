# OCR / VLM Improvement Analysis

> **Status:** analysis + decision record (2026-06). Captures the research behind the
> question "can we improve recognition quality, and should we add a GPU?" and the
> decision to **optimize the CPU pipeline first and defer all GPU work**.
> This document is a decision record, not a behavior spec — see `spec.md` for how the
> pipeline actually works. Update this file if the decision changes.

## The question

We refactored the service layers so VLM/OCR providers are swappable (`OcrProvider`,
`VlmProvider` registries). The motivating goal: **quality** — the manual OCR path
sometimes struggles on note sets in an unfamiliar "flavor" (publisher layouts/fonts
we haven't tested), so fewer page variants get recognized. Since we now run in
Docker on Fly.io (not serverless), a "runtime" can be more than an npm package —
binaries, sidecars, or even a GPU machine are on the table. Constraint at the time:
stay within the **permissive-license** scope the dependency policy had then (MIT/
Apache/BSD/ISC/MPL/LGPL allowed; GPL/AGPL/SSPL/non-commercial forbidden, because the
product was planned as closed source). The policy allows GPL-3.0 and AGPL-3.0 since
2026-12-10 (`docs/spec/architecture.md`).

## Current state (baseline)

- **VLM** — Anthropic `claude-haiku-4-5` only (`@anthropic-ai/sdk`, MIT). Fires on a
  narrow trigger: cover/photo-masked OCR, clef/key symbol tokens, rehearsal-letter
  enumeration. OpenAI provider is a stub. Prompts live in `core/src/vlm-tasks/`.
- **OCR ("manual OCR")** — PaddleOCR PP-OCRv5 via `ppu-paddle-ocr` (WASM/ONNX),
  PP-OCRv4 via `@gutenye/ocr-node` as fallback, plus the Tesseract system binary for
  0/180 disambiguation. This is the path that struggles on unfamiliar pages.
  - **Already configured correctly:** `packages/ocr/src/paddle.ts` already points
    `ppu-paddle-ocr` at the **Latin v5 recognition model + Latin dictionary**, so
    Norwegian `å/æ/ø` are in the output vocabulary. The common "English-only default
    drops diacritics" misconfiguration does **not** apply to us.
- **Runtime** — Fly.io `performance-2x` (4 GB RAM, **2 vCPU, no GPU**), region `arn`,
  scales to zero. Binaries installed via apt + invoked over IPC are licensing-OK.

## Research findings (provider landscape, mid-2026)

Four dimensions were surveyed against the licensing + CPU-feasibility constraints.

### 1. Self-hostable open-weight VLMs
- **Decisive constraint:** no useful VLM runs on a 4 GB / no-GPU CPU box — 7–8B models
  are ~100–300 s/image on CPU and won't fit in RAM. Quality-grade self-hosting needs a GPU.
- License-clean candidates (Apache-2.0/MIT **weights**): **Qwen3-VL** (2/4/8B),
  **InternVL3.5** (use 3.5, built on Qwen3 — Apache; gen-3 sizes inherit Qwen license),
  **MiniCPM-V 4.5** (Apache; verify LICENSE at pinned rev), **dots.ocr** (MIT),
  **GLM-4.1V** (MIT), **Florence-2 / Moondream** (small, CPU-runnable but too weak).
- **Forbidden weights:** DeepSeek-VL2 (field-of-use restrictions), Llama 3.2 Vision
  (700M-MAU + competitor clause), GOT-OCR2.0 (CC-BY-NC), Surya 2 / Marker (RAIL-M
  revenue-capped; Marker also GPL).

### 2. Dedicated OCR engines (CPU, permissive)
- The 2026 accuracy leaders (Surya 2, PaddleOCR-VL, olmOCR, dots.ocr) are **GPU-class
  VLMs** and/or carry non-permissive weights.
- The only permissive + genuinely CPU-fast options are **OnnxTR/docTR** (Apache code +
  weights, ~0.1–0.4 s/page, returns boxes, swappable PARSeq/ViTSTR recognizers — the
  one credible way to beat our CRNN-based Paddle on unusual serif fonts without a GPU),
  **RapidOCR** (Apache, same Paddle models as ONNX — stability/ensemble, similar ceiling),
  our current **PaddleOCR**, and **Tesseract**. Drop **EasyOCR** (stale since 2024).

### 3. Hosted VLM / OCR APIs (drop-in providers)
- Strongest doc-OCR APIs: **Google Gemini 3.x** (`@google/genai`, Apache-2.0 SDK —
  tops OmniDocBench among frontier models, best on messy/unfamiliar layouts) and a
  **tiered Anthropic** approach (keep Haiku for bulk, route hard pages to a larger
  Claude with higher-res image support). GPT-5.x is a solid second.
- Skip the dedicated OCR clouds (Azure DI, Google Document AI, Textract) and **Mistral
  OCR**: they're fixed-schema endpoints that ignore arbitrary prompts, so they can't
  emit our `[bass-clef]` tokens / rehearsal-letter JSON without breaking the
  `transcribe(image, prompt)` seam.

### 4. Music-specific OMR — not worth it
- The two capable engines (**Audiveris, homr**) are both **AGPL-3.0** — forbidden even
  as IPC sidecars for a SaaS. The one permissive engine (**oemer**, MIT) is 3–5 min/page
  on GPU and does full transcription, not our metadata tasks.
- No OMR tool does **rehearsal-letter spotting or header OCR** at all (two of our needs).
- Keep template matching + projection-profile staff counting; send the rest to the VLM.
- **Update 2026-12-09:** the repo itself is AGPL-3.0 since 2026-12-05, so the licence
  point above no longer holds (the dependency policy allows AGPL since 2026-12-10). homr
  was tried on one set and parked: `docs/ideas/musicxml-omr.md`.

### Newer Paddle versions
- We are on the current classic generation; there is **no "PP-OCRv6"**. Version-bumping
  buys nothing on accuracy, and the Latin-rec config fix is already done.
- **PaddleOCR-VL 1.6** (Apache-2.0 code **and** weights, 96.3% OmniDocBench) is the real
  leap — but it is **GPU-bound** (no ONNX/GGUF/Node path, ~minutes/page on CPU). If we
  ever run a GPU OCR sidecar, it's the best-licensed candidate to put on it.
- **PP-DocLayout** (Apache, ONNX-exportable) is the one CPU-runnable new Paddle piece
  worth a spike — a layout/region detector for header/variant segmentation, not character
  accuracy. The full PP-StructureV3 and PP-ChatOCRv4 are overkill / redundant with our VLM.

## GPU sidecar exploration (and why it's deferred)

We explored a scale-to-zero GPU machine (boot on demand, sleep when idle).

- **Fly.io blocker:** Fly is **deprecating GPUs — they stop working July 31, 2026.**
  `arn` has no GPUs anyway; the only EU GPU region is `ams` (A100 80 GB only). Building
  on Fly GPU is a ~2-month dead end. Fly points users to Modal / RunPod / Cloud Run GPU.
- **Portable design (if/when we revisit):** serve **Qwen3-VL-8B-Instruct** (Apache-2.0
  code + weights) on **vLLM**, which exposes an OpenAI-compatible `/v1/chat/completions`
  multimodal endpoint. The Node side becomes a ~30-line `VlmProvider` (`VLM_PROVIDER=
  selfhost`) — caller keeps owning prompt + parsing, so no seam rewrite. A general
  instruction-following VLM does **both** tasks (OCR-with-tokens AND rehearsal-letter
  JSON); a dedicated OCR model (PaddleOCR-VL, dots.ocr) would force a seam rewrite and
  still couldn't do the JSON task.
- **Host when revisited:** Modal (best scale-to-zero ergonomics) or Cloud Run GPU (EU
  data residency). Same wake/sleep + retry-on-cold-start pattern everywhere.

## Measured pipeline timing — the empirical pivot

Real usage is **batch**: a director scans a handful of sets in one sitting and uploads
**one note set at a time**, each **50–100 pages** (see memory `project_note_set_batch_size`).
That amortizes any GPU cold start (~60–90 s ÷ ~89 pages ≈ ~1 s/page) and makes
**throughput**, not per-page latency, the real lever.

Pulled from `stage_runs` for an 89-page set (`pHQWK1eXlsQ4Ehg9V2a5L`, "Det går et festtog…"):

| Stage | Real per-file compute | Notes |
|---|---|---|
| orient | ~1–3 s (mostly queue wait in raw numbers) | trivial |
| clean | **0.10 s** avg | negligible |
| **extract (OCR)** | **10.4 s** avg (min 4.5, max 21) | **~88% of wall-clock** |
| dedupe | 0.43 s (whole set) | negligible |
| analyze | 2.98 s (whole set) | negligible |
| store | 14.6 s (whole set) | negligible |

- **File-phase wall-clock: 527 s (8.8 min); total ≈ 9 min.**
- The bottleneck is **OCR throughput gated by `OCR_CONCURRENCY=2`** on the 2-vCPU box —
  not image processing, dedupe, or analyze (all noise), and not the VLM.
- The raw "orient/clean ≈ 254 s" figures are **queue wait, not compute** (orient and
  clean finished 0.1 s apart → the file sat enqueued, then ran fast).
- **Every one of the 89 pages ran the multi-resolution passes** (`ocrUpscaled=true`),
  i.e. the triple OCR pass (primary + 1800 + 2400, intended for dense conductor scores)
  fired on every page — ~3× the per-page OCR cost.

## Decision: optimize CPU first, defer GPU

The measurement reframes the whole question. Our slowness is **OCR throughput gated by
concurrency + a triple-pass that runs on every page** — fixable cheaply on CPU. GPU is
**not** the cheapest way to go faster; its only justification is *quality* on variants,
and that trade isn't worth the new infra (and the Fly deprecation) right now.

**Chosen — Path 1 (CPU scale-up), no GPU work for now:**
1. **Raise OCR concurrency** with a larger VM (more vCPUs) and a higher `OCR_CONCURRENCY`.
   Shipped: `performance-4x` (4 vCPU) + `OCR_CONCURRENCY=4` in `fly.toml`.
2. Projected effect: ~3–4× throughput from concurrency could take a 50–100 page set from
   ~9 min toward a few minutes, with zero quality change.

**Tried and dropped — multi-resolution pass gating:** a `decideSecondaryPasses` gate ran the
1800/2400 passes only on dense pages (`staffSystemCount >= threshold` or cover), skipping
sparse single-voice part pages. It was reverted after measurement: real sets are dense enough
that almost every page clears the threshold, and orient over-tags many part pages as `cover`
(which force the passes anyway), so the gate skipped only ~1 page per set — not worth the added
`ExtractStageInput` threading/complexity or the risk of dropping a small instrument label. The
multi-resolution passes again run on every page. If revisited, fix cover misclassification
first and re-measure the actual skip rate before reintroducing the gate.

**Deferred (revisit only if quality demands it):**
- GPU VLM-OCR sidecar (Qwen3-VL-8B on vLLM, Modal/Cloud Run) for a quality lift.
- Hosted-VLM upgrades (Gemini provider / tiered Anthropic) and the higher-res downscale cap.
- CPU OCR engine experiment (OnnxTR/docTR PARSeq) for unusual-font accuracy.
- PP-DocLayout ONNX spike for header/variant segmentation.

The CPU wins are worth taking **regardless** of any later GPU decision: they sharpen the
real question to "does VLM quality justify a GPU?" rather than "is the pipeline too slow?"
