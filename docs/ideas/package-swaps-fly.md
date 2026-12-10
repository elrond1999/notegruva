# Package swaps unlocked by the Fly + Docker runtime

The Vercel-era constraint that everything had to fit in a serverless function and a tarball is gone. This document records three concrete swap candidates surfaced when we asked "what could we now do differently?", together with licensing diligence and a real comparison against what ships today.

Source code references are absolute paths into this repo. License determinations were verified against upstream `LICENSE` files and the npm registry — see the URLs inline rather than trusting summaries.

## Dependency-policy reminder

All three candidates must clear the bar set in `docs/spec.md` → "Dependency policy". When this was written the product was planned as closed source, so AGPL/GPL-without-linking-exception/SSPL/BSL/non-commercial licenses were disallowed in the runtime path. Since 2026-12-10 the policy allows AGPL-3.0 and GPL-3.0 (Notegruva is open source under AGPL-3.0). GPL system binaries invoked over IPC sat outside that prohibition: see Option 1.

---

## Option 1 — PDF rasterization: swap `unpdf` for `poppler-utils` subprocess

### Current implementation

`apps/web/src/lib/pdf-split.ts` uses `unpdf@1.6.0` to turn uploaded PDFs into PNG pages:

- `extractImages()` — scanned-PDF fast path (raw embedded pixels → PNG via `sharp`)
- `renderPageAsImage()` at 400 DPI — fallback, drives `pdfjs-dist@5.6.205` through `@napi-rs/canvas@0.1.97`

This was chosen when we ran on Vercel serverless: no native binaries allowed, everything had to fit in one Node process. The CLI does the opposite — `packages/core/src/pdf/index.ts` shells out to `pdfimages`/`pdftoppm` from poppler-utils for a documented 5–10× speedup on scanned PDFs.

`poppler-utils` is already installed in the Fly Docker image (see `Dockerfile`); the web app just isn't using it.

### Proposed change

Replace the `unpdf` path in `pdf-split.ts` with the same subprocess pattern the CLI uses. Either share the implementation from `packages/core/src/pdf/index.ts` directly or fork a thin web-app variant that returns buffers instead of file paths.

### Licensing

| Package | License | Source |
|---|---|---|
| `unpdf@1.6.x` | MIT | <https://github.com/unjs/unpdf/blob/main/LICENSE> |
| `pdfjs-dist@5.x` | Apache-2.0 (with patent grant) | <https://github.com/mozilla/pdf.js/blob/master/LICENSE> |
| `@napi-rs/canvas` | MIT | <https://github.com/Brooooooklyn/canvas/blob/main/LICENSE> |
| `poppler-utils` (binary, via apt) | `(GPL-2.0-only OR GPL-3.0-only) AND GPL-2.0-or-later AND LGPL-2.0-or-later AND LGPL-2.1-or-later AND MIT` per Fedora SPDX | <https://packages.fedoraproject.org/pkgs/poppler/poppler-utils/> |

The non-obvious one is poppler. The folklore claim "anything using poppler must be GPL" applies to code linking `libpoppler` in-process; it does not apply to fork+exec of `pdfimages`/`pdftoppm`. The FSF GPL FAQ's "MereAggregation" / "what counts as combining" entries explicitly treat programs that communicate at arms-length via pipes, sockets, command-line arguments, or temp files as separate programs (<https://www.gnu.org/licenses/gpl-faq.html>). The arms-length pattern is exactly what `execFile("pdfimages", […])` is. Notegruva's own code is therefore unaffected by poppler's copyleft. This is a well-established reading rather than a novel interpretation, but the policy section in `docs/spec.md` should document it once so it's not re-litigated each time.

### What we'd gain

- **Lossless image extraction** of JPEG, JPEG2000, CCITT G4 streams typical in archive scans. `pdfimages` reads the embedded XObject as-is; pdfjs re-decodes through a canvas. (Wikimedia Commons recommends `pdfimages -all` for this exact use case: <https://commons.wikimedia.org/wiki/Commons:Extracting_images_from_PDF>.)
- **Out-of-process memory cost**. A single 400 DPI A3 page held as RGBA in `@napi-rs/canvas` is ≈120 MB on the Node heap. Poppler runs in a child process with its own RSS; OOMs surface as a non-zero exit code we can recover from rather than killing the Next.js process. We bumped the Fly VM to `performance-2x` last week specifically to absorb OOM kills (`a30adc8 Bump Fly VM to performance-2x (4 GB) to fix OOM kills`), so this is not hypothetical.
- **No more in-process JS eval'ing untrusted PDF content**. pdfjs had CVE-2024-4367 (arbitrary JS execution via FontMatrix → `eval`, CVSS 8.7) affecting `< 4.2.67`; we're on 5.6.205 so we are not affected today, but the *class* of vuln remains because pdfjs parses untrusted input in-process. Poppler's CVE history is bounded by the subprocess sandbox — CVE-2025-52885 / 52886 (UAF in StructTreeRoot) and CVE-2025-11896 are all C++ memory bugs whose blast radius stops at the child process.
- **One PDF path for the whole codebase** — the web app stops diverging from the CLI on a load-bearing operation.

### Risks / what to verify

- **CMYK / DeviceN colorspaces**: `pdfimages` returns raw image XObjects in their native colorspace. If a scan stores a CMYK JPEG, we get CMYK output and `sharp` has to convert. Check on a CMYK sample before merging.
- ~~`isEvalSupported` in unpdf is unverified~~ — **confirmed safe**. `unpdf@1.6.0/dist/index.mjs:65` sets `isEvalSupported: false` (and `disableFontFace: true` for Node) by default. We are not exposed to CVE-2024-4367-class risks via the existing path. <https://github.com/mozilla/pdf.js/security/advisories/GHSA-wgrm-67xf-hhpq>
- **Behavior diff**: run the existing PDF fixture set through both paths and diff PNG output before flipping the default.
- **Spawn cost**: 20–50 ms per invocation on Linux. Use one invocation per document, not per page.

### Recommendation

**Swap.** Low licensing risk (FSF doctrine is clear), real technical wins on memory and image fidelity, eliminates a CLI/web divergence, and unblocks deleting `unpdf`, `pdfjs-dist`, and `@napi-rs/canvas` from the web app's dependencies once rollout is clean.

Suggested sequence: (1) port the CLI's poppler path to a buffer-in/buffer-out function in `packages/core/src/pdf/`; (2) wire it into `apps/web/src/lib/pdf-split.ts` behind an env flag with `unpdf` as the off-state; (3) diff fixture output; (4) flip the flag default; (5) one release later, remove `unpdf`/`pdfjs-dist`/`@napi-rs/canvas` from `apps/web/package.json`.

---

## Option 2 — Primary OCR: **don't** swap engines; switch `ppu-paddle-ocr` to Latin v5 weights

This option was originally framed as "swap the JS wrapper for a native PaddleOCR sidecar". The research changed the conclusion.

### Current implementation

`packages/core/src/ocr/paddle.ts` instantiates `ppu-paddle-ocr@5.1.1` with no recognition model specified (the call passes only `processing` and `detection`):

```ts
const svc = new PaddleOcrService({
  processing: { engine: "canvas-native" },
  detection: { maxSideLength: 1920, minimumAreaThreshold: 10 },
})
```

**Confirmed** by reading the library source (`processor/paddle-ocr.service.js`): when `options.model.recognition` is undefined, `initialize()` falls through to the default URL `https://media.githubusercontent.com/media/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main/recognition/multi/en/v5/en_PP-OCRv5_mobile_rec_infer.onnx` and the matching `ppocrv5_en_dict.txt`. We are loading the **English-only** PP-OCRv5 mobile recognition model and an English-only character dictionary.

We OCR Norwegian sheet music. The English dictionary does not contain `å æ ø Å Æ Ø`, so even when detection finds the glyph correctly, recognition has no token to decode it to. The Latin v5 dictionary (`ppocrv5_latin_dict.txt`, fetched and verified) contains all six characters.

### Proposed change

Configure `ppu-paddle-ocr` to use the `latin_PP-OCRv5_mobile_rec` recognition model + Latin character dictionary. Both verified to exist in the upstream models repo:

- Model: <https://media.githubusercontent.com/media/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main/recognition/multi/latin/v5/latin_PP-OCRv5_mobile_rec_infer.onnx>
- Dict: <https://raw.githubusercontent.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main/recognition/multi/latin/v5/ppocrv5_latin_dict.txt>

The library accepts URLs, paths, or ArrayBuffers. The minimal change passes both URLs as strings; first run downloads to `~/.cache/ppu-paddle-ocr` and subsequent runs hit the cache. Reference for the Latin model's language coverage: <https://github.com/PaddlePaddle/PaddleOCR/blob/main/docs/version3.x/algorithm/PP-OCRv5/PP-OCRv5_multi_languages.en.md>.

This is a one-call-site change in `paddle.ts`, not an engine swap.

### Licensing

| Package | License | Source |
|---|---|---|
| `ppu-paddle-ocr` (npm) | MIT | <https://raw.githubusercontent.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr/main/LICENSE> |
| `ppu-paddle-ocr-models` (the weights it pulls) | Apache-2.0 | <https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models> |
| `@gutenye/ocr-node` (current v4 fallback) | MIT | <https://raw.githubusercontent.com/gutenye/ocr/main/LICENSE> |
| Upstream `PaddlePaddle/PaddleOCR` | Apache-2.0 | <https://github.com/PaddlePaddle/PaddleOCR> |
| PP-OCRv4 / PP-OCRv5 weights | Apache-2.0 (no separate weights license; project LICENSE applies) | <https://github.com/PaddlePaddle/PaddleOCR/issues/11634> |
| `paddleocr` (PyPI, would be needed for sidecar) | Apache-2.0 | <https://pypi.org/project/paddleocr/> |
| `paddlepaddle` framework wheel | Apache-2.0 | <https://pypi.org/project/paddlepaddle/> |
| `RapidOCR` (alternative sidecar candidate) | Apache-2.0 | <https://github.com/RapidAI/RapidOCR> |

**One AGPL booby-trap to remember if we ever do go to a Python sidecar**: the `paddleocr` PyPI package has an optional `doc-parser` extra that pulls in PyMuPDF (AGPL-3.0). A plain `pip install paddleocr` does not include it, and we'd feed it images anyway (PDF rasterization is Option 1's job), so it is avoidable — but a future maintainer should not be free to `pip install 'paddleocr[doc-parser]'`. If we ever stand up that sidecar, pin a `requirements.txt` and review additions. See <https://github.com/PaddlePaddle/PaddleOCR/issues/11634>.

### Why not the native Python sidecar after all?

The original swap pitch was "native PaddleOCR is faster and uses larger weights." The research found three reasons the sidecar costs outweigh the wins on our specific deployment:

1. **Memory leaks in native PaddleOCR are extensively reported** — issues [#7823](https://github.com/PaddlePaddle/PaddleOCR/issues/7823), [#11639](https://github.com/PaddlePaddle/PaddleOCR/issues/11639), [#15631](https://github.com/PaddlePaddle/PaddleOCR/issues/15631), [#16173](https://github.com/PaddlePaddle/PaddleOCR/issues/16173). Multiple users report RSS climbing past 9 GB on a few thousand images. Our Fly VM has 4 GB total, shared with Next.js + Playwright + Chromium.
2. **Container size** balloons by ~500 MB–1 GB (`paddlepaddle` wheel alone is ~195 MB, plus `opencv-python` and transitive deps).
3. **Two-process lifecycle** under Fly scale-to-zero is more failure modes (Python supervisor, port readiness, restart on OOM). The current in-process design boots in one place and either works or doesn't.

`ppu-paddle-ocr` loads the same Apache-2.0 ONNX weights via `onnxruntime-node`. No documented systematic accuracy gap exists between Paddle Inference and ONNX Runtime on these models; ppu-paddle-ocr's own benchmarks claim no measurable accuracy loss from INT8 quantization on x86-VNNI hardware. The "we should use native because accuracy" argument is unsupported.

### Risks / what to verify

- ~~Confirm the current default model~~ — **done**. Verified by reading `processor/paddle-ocr.service.js`: with no `model` field, `initialize()` defaults to the English-only PP-OCRv5 recognition model + English dictionary. This is unambiguously a fix, not a feature add.
- ~~Re-measure on a Norwegian fixture~~ — **done, partial win.** New test `packages/core/src/ocr/paddle.pixel.test.ts` runs `scan()` against `cover-festtog-perfect.png`. Findings:
  - **`æ` decodes correctly** on body text — composer line reads `"musikk: carl-andreas næss"`. Under the English default this would have been lost.
  - **Uppercase `Å` in bold title typography drops to plain `A`** — `"DET GÅR ET FESTTOG"` reads back as `"det gar et festtog"`. The mobile recognition model isn't trained well on stylized cover titles.
  - **Verdict**: Latin v5 is strictly better than English-only (we gain æ/ø on credits and most body text), but **cover titles with stylized Å still lose the diacritic**. This is a residual gap, not a regression.
  - **`latin_PP-OCRv5_server_rec` does not exist.** Upstream PaddleOCR PP-OCRv5 ships server-grade weights for Simplified/Traditional Chinese + English + Japanese only. Every non-CJK language (Latin, Cyrillic, Greek, Arabic, …) is mobile-only. Confirmed against upstream docs at `docs/version3.x/algorithm/PP-OCRv5/PP-OCRv5_multi_languages.en.md` and `docs/version3.x/module_usage/text_recognition.en.md`. Not an avenue.
  - **Tesseract isn't the answer either.** Tested `tesseract -l eng+nor --psm 6` against the same `cover-festtog-perfect.png` fixture: it reads `"GAR"` (same Å drop as Paddle) AND reads `"Ness"` instead of `"Næss"` (loses the æ that Paddle catches). Plus it picks up substantial noise from the marbled photo borders that Paddle's photo-masking would suppress. Promoting Tesseract for diacritic recovery would regress the body-text case and fix nothing.
  - **What's left for the stylized-title Å gap**: LLM post-processing on titles (reconstruct Norwegian word from context — e.g. `"DET GAR ET FESTTOG"` → likely `"DET GÅR ET FESTTOG"`), title-region image preprocessing (sharpen/threshold before OCR), or accepting the gap and addressing it with real production data later. No engine swap currently available solves it.
- **Cold-start blob fetch**: first load downloads the model (~10 MB range) and dict to `~/.cache/ppu-paddle-ocr`. On Fly's scale-to-zero VM that cache disappears when the VM shuts down. Either bake the files into the Docker image at build time, or accept a one-time cold-start tax per machine lifetime.
- **Single-maintainer risk**: `ppu-paddle-ocr` is functionally one developer (`snowfluke`, 179 commits; next contributor is Dependabot). Latest release v5.4.4 on 2026-05-14, healthy cadence, but if upstream stalls we have a problem. **Mirror the model weights to our own S3** while they are Apache-2.0 and easy to redistribute — we already run S3 for blobs.
- **Drop `@gutenye/ocr-node` as a fallback**. It is stuck on PP-OCRv4, last release Dec 2024, with the v5-upgrade issue still open. It is not earning its slot. The chain becomes PP-OCRv5 → (Option 3 below) Tesseract → Vision.
- **Document the contingency plan**: if `ppu-paddle-ocr` is ever abandoned, the replacement is **RapidOCR as a Python sidecar** (Apache-2.0, ONNX-based, more actively maintained per stars/issue ratio, avoids the `paddlepaddle` framework and its memory issues). Not native PaddleOCR.

### Recommendation

**No engine swap. Two changes instead:**

1. **This week**: configure `ppu-paddle-ocr` to load `latin_PP-OCRv5_mobile_rec`, re-OCR a few Norwegian-cover fixtures, compare title extraction to current baseline.
2. **This quarter**: mirror the model weights we depend on to our own S3 bucket and point `ppu-paddle-ocr` at the mirrored URLs, so we are not dependent on an external GitHub release page at runtime.

Document RapidOCR Python sidecar as the documented contingency. Drop `@gutenye/ocr-node` once Option 3 (Tesseract as fallback) is in.

---

## Option 3 — Promote Tesseract from "orientation only" to a real OCR fallback

### Current implementation

`tesseract-ocr`, `tesseract-ocr-eng`, `tesseract-ocr-nor` are installed via apt in our Docker image. `packages/core/src/util/which.ts` probes for the binary; the orientation code in `packages/core/src/clean/orient/` calls it via `--psm 11` (sparse text) and uses the result for 0°/180° disambiguation only. If both PaddleOCR engines fail on a page, today there is no recovery path before we either give up or escalate to Claude Vision.

### Proposed change

Add a new module that runs Tesseract on the cleaned page as a third-tier OCR engine in the chain:

```
PP-OCRv5 → Tesseract (NEW) → Vision (existing escalation)
```

Invoke via `tesseract <img> stdout -l eng+nor --psm 6 tsv` (PSM 6 = uniform block of text — more appropriate than `--psm 11` for cleaned, deskewed pages). Parse the TSV into `{ word, bbox, conf }` records and feed the existing parser.

### Licensing

| Component | License | Source |
|---|---|---|
| Tesseract | Apache-2.0 | <https://github.com/tesseract-ocr/tesseract/blob/main/LICENSE> |
| `tessdata` (`eng`, `nor`) | Apache-2.0 | <https://github.com/tesseract-ocr/tessdata/blob/main/LICENSE> |
| `tessdata_best` | Apache-2.0 | <https://github.com/tesseract-ocr/tessdata_best> |
| `node-tesseract-ocr` (npm wrapper) | MIT | <https://github.com/zapolnoch/node-tesseract-ocr> |
| `tesseract.js` (WASM wrapper) | Apache-2.0 | <https://github.com/naptha/tesseract.js> |

Clean across the board.

### Why this is unblocked now

Nothing about Tesseract was blocked by serverless specifically — but the apt-installed binary is already in our Fly image (for the orientation use), so the marginal cost of *using* it for OCR fallback is zero. Pre-Fly we would have had to ship Tesseract through `tesseract.js` (WASM in-process), which has known monotonically-growing heap behavior on long-running Node processes (<https://github.com/naptha/tesseract.js/issues/977>). Post-Fly we can just subprocess the binary.

### Quality on Norwegian printed text

Tesseract 5 LSTM with `-l eng+nor` is genuinely usable on clean black-on-white scans — `tessdata_best/nor.traineddata` is trained on ~400k textlines across ~4500 fonts and handles `å æ ø` natively. In comparative tests it trails PaddleOCR on real-world documents (F1 0.797 vs 0.938 in one 2025 study; <https://www.koncile.ai/en/ressources/paddleocr-analyse-avantages-alternatives-open-source>), so we should not expect it to *match* Paddle. The value is **recall on pages PaddleOCR failed on** — for those pages we currently return empty OCR and lean on the Vision escalation. Even a 50% rescue rate is free signal at near-zero cost.

### Wrapper comparison

We do **not** need a wrapper. The candidates and verdicts:

- **`node-tesseract-ocr`** (MIT, dormant since v2.2.1 in May 2021): 100-line subprocess shim. Replaces ~30 lines we'd write ourselves. Adds a dependency. Skip.
- **`tesseract.js`** (Apache-2.0, actively maintained, v7.0.0 Dec 2025): WASM-in-process. Roughly 2–3× slower than native and uses noticeably more RAM; known heap-growth issue with long-running workers requires worker recycling. On a 4 GB VM that already runs PaddleOCR + Chromium, that is the wrong choice. Skip.
- **Raw subprocess** (what we already do for orientation): matches the existing pattern in `packages/core/src/clean/orient/`, no new dep, consistent error handling, gives full TSV/hOCR access. **This is the right shape.**

### Confidence and bbox output

Tesseract's TSV output gives per-page/block/paragraph/line/**word** rows with `level`, `left/top/width/height`, and `conf` (0–100). hOCR and ALTO are also available. The parser already consumes per-line bounding boxes and confidence from Paddle, so the TSV → parser shape is a direct translation. TSV format reference: <https://tomrochette.com/tesseract-tsv-format/>.

### Risks / what to verify

- **Memory**: native Tesseract 5 with `tessdata_fast` (what `apt` installs by default) is ~150–250 MB resident per invocation; with `tessdata_best` it is 400–600 MB. Stay on `tessdata_fast` initially.
- **Latency**: ~1–3 s native on a typical 2500px-wide page on a modern x86 core; ~2–4 s on `performance-2x`'s shared 2 vCPU. Acceptable for a fallback that only runs when Paddle returned nothing usable.
- **Output discipline**: the parser must treat Tesseract output as low-trust — confusions like `1/l/I`, `0/O`, and diacritic dropouts are common on small body text (instrument labels, arranger lines). Confidence gating before parsing is required.
- **No quality-bar regression on already-good Paddle pages**: only invoke Tesseract when Paddle confidence is below threshold, never as a parallel signal that could override a confident Paddle reading.

### Recommendation

**Yes, promote.** Apache-2.0 throughout, the binary is already paid-for in the image, the integration shape is consistent with how we use Tesseract today for orientation, and adding a third-tier fallback is strictly additive to recall. Implementation: a new module that mirrors the existing orient/Tesseract shell-out pattern, invoked from `extract-stage.ts` only when the Paddle result is empty or low-confidence. If accuracy on Norwegian body text turns out insufficient, the upgrade is dropping in `tessdata_best/nor.traineddata` (still Apache-2.0) before considering any wrapper.

---

## Cross-cutting follow-ups

- **Document the GPL-via-subprocess doctrine** in `docs/spec.md` → "Dependency policy" so Option 1's compliance rationale is durable. The section already mentions IPC-invoked GPL system packages; this is the canonical example.
- **Mirror Apache-2.0 model weights to our S3 bucket** while we are still free to do so without coordination. This protects against `ppu-paddle-ocr-models` going dark and removes the cold-start blob fetch on Fly.
- **Add a `LICENSES.md` (or PR-time check) for new runtime dependencies.** The policy is now in `docs/spec.md`; the operational check at PR time is not.
- **`@gutenye/ocr-node` is the dependency we can delete** once Option 3 is in. Its slot becomes Tesseract.
- **Supply-chain cooldown applies to any bump done here.** Per project policy (no packages <7 days since publish), check `npm view <pkg> time.<version>` before bumping. As of writing, `ppu-paddle-ocr@5.4.4` (published 2026-05-14) is still inside the 7-day window — we'd stay on `@5.1.1` for any minimal-config implementation of Option 2 anyway.

## Decision status

| Option | Verdict | Effort | Order |
|---|---|---|---|
| 1. unpdf → poppler | Swap | Medium (port + feature flag + fixture diff) | After Option 2 (lower urgency, has rollback path) |
| 2. Configure Latin v5 weights | Do, but framed as config fix, not engine swap | Small (one config + verification) | First — likely highest user-visible impact for Norwegian text |
| 3. Tesseract as 3rd-tier fallback | Promote | Small (new module, mirror of orient pattern) | Second — strictly additive recall, low risk |

None are committed. All three pass the dependency policy.
