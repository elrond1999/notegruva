# Read text in every direction

Status: done
Date: 2026-12-12

## Why

Some scores print the name of each staff turned 90°, reading bottom to top,
next to the start of the staff. The first score page of *That's Entertainment*
(Bill Moffit's Soundpower Series, uploaded 2026-12-10) does this for its 13
wind staves. OCR reads only text that runs across the page. So the page's text
held only the three percussion labels below the system ("FIELD DRUMS", "4 Pitch
Bongo-timbale Cluster", "3 PITCH TIMP-TOMS"), and the page became page 4 of the
drums part instead of a score page.

The owner's rule (2026-12-12): OCR must read text in any direction, not only
these labels.

## What changes

- After orient has turned the page upright, extract reads the whole page three
  more times with Paddle: turned 90° (text that reads bottom to top), turned
  -90° (top to bottom) and turned 180° (upside down). The pass at 0° is the
  page's OCR as today.
- Every line the three passes read is stored as read in `turnedLines`, each
  with its direction and its place on the upright page. `rawLines` and
  everything that reads them (titles, credits, grouping) stay as they are.
- The parser reads instruments from the turned lines too. A page whose turned
  lines name three or more instruments is a score page, unless it prints an
  instrument list. Those instruments count like the score's other staff labels
  (they give the expected voices only in a set with no instrument list).
- Pages stored before the change have no `turnedLines`.
  "Kjør på nytt → OCR + Analyse" reads them for one set.

Spike (2026-12-12, that page's cleaned image, 4048 × 2834 px, on a laptop):

| turn | time | lines | text with words |
|---|---|---|---|
| 0° | 1.2 s | 44 | the title, credits and the three percussion labels |
| 90° | 0.8 s | 37 | "BASS BAR. TROMBONES HORNS", "CORNETS", "Eb SAXES CLARS FL.", "TRP. TEN. ALTO PIC." |
| -90° | 0.8 s | 43 | none, only music read as letters |
| 180° | 0.6 s | 38 | none, only music read as letters |

So one 90° pass reads every wind label, and the two other passes return
lines that are noise on a page with no such text. The noise is why the turned
lines are kept apart from `rawLines`: a title or a credit is never read from
them.

## Cost

In production over the last 30 days the base Paddle pass took 4.7 s on
average (p95 10.7 s) and the whole extract 7.2 s, on shared worker Machines.
Three more full-page passes are about three more base passes of CPU, so the
CPU time of extract roughly doubles. They run in parallel with the other
passes, so the wall time grows less, but a printer batch keeps workers busy
longer. Compute was about $1.5 a day on a 1,400-page day (2026-11), so
expect up to about $1.5 more on such a day.

## Out of scope

- Using turned lines for titles, credits, part labels or grouping. They are
  stored, so a later change can.
- Folding the margin pass (`marginLines`) into the 90° and -90° passes. The
  store's order line is small and grey, and was read only from a cut-out strip.

## Decisions

- 2026-12-12: read the whole page at 90°, -90° and 180°, not only a strip
  beside the staves (the owner, after the strip version of this proposal).
- 2026-12-12: keep the turned lines apart from `rawLines`. The spike's -90° and
  180° passes read only noise on that page, and titles, credits and grouping
  read `rawLines`.
- 2026-12-12: store the lines as read and leave their meaning to the parser, as
  with `marginLines`, so a later rule needs no new OCR.
- 2026-12-12: the owner approved by asking for the PR. The stored pages are not
  read again in this change: a set is read again with "Kjør på nytt → OCR +
  Analyse". A backfill command can come later if old scores turn up.
- 2026-12-12: a turned line is matched whole and word by word, and the reading
  that names more instruments wins. One row of labels comes back as one line
  ("BASS BAR. TROMBONES HORNS" names only the trombone read whole). A tie goes
  to the whole line, so "Bass Drum" stays one instrument.
- 2026-12-12: the browser never gets the turned lines: no view shows them, and
  they are mostly music read as letters.

## Open questions

None.
