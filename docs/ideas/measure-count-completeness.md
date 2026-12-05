# Measure count ("takter") as a stronger voice-completeness signal

Voice completeness today (`apps/web/src/app/notesett/[id]/_components/voice-completeness.ts`) is gauged by staff-system count per voice with a fallback final-barline detection and a page-index sequence-gap check. Each voice in a piece has roughly the same number of staves *only* when the engraving density is similar — a rest-heavy voice (piccolo, percussion) and a melody-heavy voice (1st cornet) can have very different staff counts on the same piece, so the staff-count signal only catches gross outliers.

The proposed signal is **total measures of music**, summed per voice. Every voice on the same piece plays the same number of total measures by definition, so cross-voice consistency on this number is a much tighter completeness check than staff count.

## What's already built (shelved)

A spike that takes a cleaned page image and returns an estimated measure count:

- `packages/core/src/orient/measure-count.ts` — detects staff systems (lowered ink threshold + 4-line cluster tolerance for faded scans), counts barlines per staff, and finds multi-measure-rest blocks (thick horizontal bar centered on the middle staff line, with tight drift for 5-line clusters and a wider budget for 4-line clusters).
- `packages/core/src/orient/rest-multipliers.ts` — for each detected rest block, crops the header region above the bar, composes all crops into one strip, runs PaddleOCR once on that strip, and maps each digit-only OCR line back to its rest by Y position.
- `scripts/spike-measure-count.ts` — pulls every page of a note set from the dev DB, runs both detectors, prints per-voice totals with the cross-voice median and LOW/HIGH outlier flags.

The estimated total per voice is `barlines + sum(multiplier - 1)` across all the voice's pages.

## State on Loch Lomond (`rC4y7xeUyxScBwHoWBZj2`)

- Median total across 31 voices: 190 measures (matches actual piece length)
- 27 of 31 voices land within ±50 % of median
- Outliers correctly flagged: `percussion 2` (LOW — only 1 page in DB), `clarinet Bb 1`, `clarinet Eb 1`, `tenor sax 1` (HIGH — barlines inflated by dense note stems)
- 100 % multiplier-OCR read rate on cleanly-engraved voices (baritone, percussion, tuba, string bass)

## Why it's not wired in yet

Three precision gaps that need closing before this can be a hard completeness check:

1. **Beam-between-notes false positives on dense pages.** A horizontal beam connecting two beamed notes can sit nearly on the middle staff line, with the same 5–8 px thick centered ink run as a real rest bar. Tightened drift for 5-line clusters helps; structural flanking (note vs barline on each side) was tried but couldn't avoid over-rejecting at the start of staves (clef + time signature look like "no barline"). On flute 2 p1 specifically, most "rests" detected are these beams.
2. **Barline over-counting on melody-heavy voices.** Note stems on staves with lots of high notes brush the 85 % staff-height threshold for barline detection, inflating the count. This is what's pushing the HIGH-flagged voices above the median.
3. **Missing rests on some compact engravings.** Voices like `alto sax 1` come in well below median (115 vs 190) because their multi-measure rests aren't being detected — engraver-specific bar thickness or layout that the current thresholds don't cover.

## Suggested shape if we pick this up

- Treat the signal as **a secondary completeness check, not a replacement** for staff count. The two catch different failure modes.
- Plumb total-measures through `voice-completeness.ts` alongside the existing inputs; flag `total < 0.5 × median` as a structural-shortness signal.
- Before promoting: close gaps 1 and 2 above. Gap 1 needs a way to tell "beam between notes" from "rest bar with adjacent rehearsal mark" — possibly via column-level vertical-stem detection within the candidate's flanking window. Gap 2 needs a barline detector that excludes columns with run length matching note-stem patterns (≈ pitch × 2.5) rather than the current "≥ 85 % of staff" threshold.
- Re-validate on at least 2 more note sets beyond Loch Lomond before wiring in — the engraving conventions vary by publisher.

## Decision deferred

Detector is at "useful but imperfect" — good enough to surface obvious missing-page cases (median + LOW/HIGH flag is genuinely informative), not yet good enough to fail a voice on. Pick this up when the staff-count signal alone proves inadequate on a real reported bug, or when there's appetite to close the precision gaps and replace the current heuristic.
