# Model vendors get text only

Status: done <!-- proposed | approved | building | done -->
Date: 2026-12-15

## Why

Sheet music is licensed, and the owner's rule is that licensed material never
goes to an AI model vendor, in production as well as in development. The
product does not follow that rule today. For an org with the `ai` feature flag,
two of the three model calls send the page image as scanned, staves and notes
included: `ocr-vision` (the whole page) and `rehearsal-marks` (the whole page or
two bands). Only `analyze-metadata` sends text. The mask that covers the staves
is development tooling; nothing in the product calls it.

No model call has run in production since 2026-11-12, so nothing leaks today.
But the only thing that stops it is that no org is served the flag.

## What changes

- **No page image goes to a model vendor, for any org, with no setting.** Not a
  full page, a band, a crop or a masked copy.
- **What may go to a vendor is text outside the music:** the words OCR read
  outside the music regions (title, credits, part names, headings). Words inside
  the music regions, where lyrics stand, stay on our machines. The per-org
  opt-in (`ai` flag) still decides whether an org's text goes at all.
- **A task that must see the page runs on a model on our own machines, or not
  at all.** None is installed, so the two page-reading tasks stop:
  - Rehearsal marks come from the local detector only (it already reads most
    pages; the vendor call was a fallback).
  - Clefs and key signatures come from template matching only.
  - A cover with a photo is read by Paddle, as it is today for an org without
    the flag.
- **"Kjør AI OCR" leaves the page viewer.** It asked a vendor to read the page
  image, so it has nothing left to call.
- **The vendor image code is removed**, not switched off: the Anthropic and
  Gemini image providers and the OpenAI skeleton in `packages/vlm`. The
  `VlmProvider` interface and its registry stay, for a local model. A test
  lists the files that may import a vendor SDK (one: the analyze stage's text
  call) and fails on any other.

For a director nothing changes today, since no org has the flag: pages are read
exactly as they are now.

## Out of scope

- The per-org opt-in for text. It stays as it is.
- Installing a local vision model. This change only keeps the door open.
- New text tasks (the "set map" spiked on 2026-12-15: page order, gaps and
  misfiled pages from OCR text). Its own proposal; it must stay inside this
  rule.
- The masked copy for development agents. Unchanged.
- `docs/ocr-vlm-analysis.md` and other notes from before this flow. They stay
  as history.

## Decisions

- 2026-12-15 (owner): AI is used only for text-only, licence-free tasks, in
  production too. A model that reads the page is allowed only when it is an
  open model we run ourselves, which we do not do today.
- 2026-12-15 (owner): the vendor image code is removed, not blocked. A blocked
  path can be unblocked by mistake, and a provider whose only input is an image
  has no use left. The Gemini provider and its eval work (validated 2026-06-12)
  live on in git history only.
- 2026-12-15 (owner): "text outside the music regions" is the line for
  licence-free text. It keeps titles, credits, part names and headings such as
  "5. Stille Nacht", and leaves out lyrics.

## Open questions

None.
