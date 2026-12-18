# Review voice suggestions from saved OCR

Status: done
Date: 2026-12-18

## Why

The parser can learn an instrument label after its pages have already been scanned. Directors need a way to try the new parser on those pages and see where they would go before editing the set.

## What changes

Add **Foreslå stemmer fra OCR** to *Ukategorisert*. Run the current text-based classifier on the set's saved OCR and let a member choose which suggestions to apply.

## Out of scope

Bulk reclassification, OCR or image processing, external model calls and changing pages that already have a voice.

## Decisions

The owner approved the staging preview and selective apply workflow in the conversation. A suggestion can edit only an active page without a voice or a manual, approval or rescan decision.

## Open questions

None.
