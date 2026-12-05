# Chrome Prompt API as a tier-2 OCR/analyze fallback

Chrome ships an on-device Gemini Nano model via the [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) (stable in Chrome 138+). It accepts image input and supports JSON-Schema-constrained output, which is essentially what `detectWithVision` (`packages/core/src/ocr/claude-vision.ts`) does today against the Anthropic API.

Today's fallback chain is OCR → remote Vision. The proposed chain is **OCR → in-browser Gemini Nano → remote Vision**, with the in-browser tier running as a progressive enhancement only when the API is available.

## Why it's interesting

- Cuts remote-Vision spend on the cover/overview pages that currently trigger it (see `paddleLooksThinForCover` / `photoMaskedCover` in `packages/core/src/pipeline/stages/extract-stage.ts`).
- Fully on-device — no data leaves the user's machine for that tier.
- Same JSON-schema output shape we already build in the analyze stage, so the integration surface is small.

## Why it's not obvious

- **Architectural mismatch.** The pipeline runs server-side on Vercel; the image isn't in the browser when extract decides it needs help. Two integration shapes:
  1. **Pre-upload extraction** — browser checks `LanguageModel.availability()` on file drop, runs Nano against the image, ships the result up as an upload-time hint that lets the server skip the remote Vision call.
  2. **Server-signalled** — SSE message back to the client says "OCR was thin on file X," client runs the model on the cached blob and posts text back. Lower wasted work, but only works while the upload tab is open.

  Pre-upload is the cleaner fit for the stated chain.

- **Reach is narrow.** Desktop Chrome (Win 10/11, macOS 13+, Linux, ChromeOS Plus) only — no Android, no iOS, no Safari/Firefox. Hardware floor is >4 GB VRAM, 16 GB RAM, 4+ cores, 22 GB free disk for the model. A director scanning from a phone gets nothing. The savings have to be measured per-user, not in aggregate.

- **Other constraints.** Not available in Web Workers. No function calling — JSON Schema via `responseConstraint` is the only structured-output path. `contextWindow` is finite and queryable; long prompts can throw `QuotaExceededError`.

## Suggested shape if we pick this up

- Treat Nano as a *hint layer*, not a replacement. Server pipeline stays authoritative.
- Run it on cover/overview pages only — those are the pages where remote Vision earns its keep today.
- Schema mirrors what analyze already produces (title, composer, lyricist, arranger, instrument).
- Feature-detect with `await LanguageModel.availability({ expectedInputs: [{ type: "image" }] })` and silently fall through on anything other than `'available'`.
- Skip the remote Vision call only when the local result has high confidence *and* agrees with Paddle.

## Decision deferred

Not committing yet. The win depends on (a) what fraction of our users are on hardware that qualifies and (b) how much of our remote-Vision spend is on cover pages specifically. Worth revisiting once we have usage data and a stronger reason to cut Anthropic spend.
