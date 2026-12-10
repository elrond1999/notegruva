# Director score from the parts, and parts from a score

Many sets arrive without a conductor's score: the publisher sells it separately, or it got lost. The director still wants one. The idea: cut every bar out of every part scan and paste them into one shared score, bar N of every part in one column, printed as a folded booklet (A3 sheet folded to A4 pages, or A4 sheet folded to A5 pages).

**Verdict: feasible.** A spike built a 12-page score from *Theme From Spider-Man* (`rgvFSS4Ao0BPPYCjjuIaz`, Hal Leonard, 23 parts): 21 of 23 parts line up on all 70 bars, checked against the bar numbers printed in boxes in every part. The 2 left out are data problems the spike flags (see *Known gaps*).

## Why "stack the lines" does not work

Every part breaks its lines at different bars, and compresses rests into multi-bar rests ("3" over a thick bar = three bars of rest). Flute line 1 is bars 1-9, tuba line 1 is bars 1-7. So the unit we cut must be **one bar**, and every bar needs its absolute bar number.

## How the spike does it

Code: `apps/web/scripts/spike-director-score/` (`main.mts` drives it; `npx tsx scripts/spike-director-score/main.mts <noteSetId> <outDir>` from `apps/web`, read-only prod queries via `.env.local`).

1. **Staves.** Staff lines are row-ink peaks in the middle 40% of the page (over the full width, a few tenths of a degree of skew smears each line across many rows). Five evenly spaced lines make a staff; a per-column offset follows the skew sideways.
2. **Bars.** A barline is a thin vertical run from the top to the bottom line that does not stick out of the staff (stems through ledger notes do) and has no notehead next to its ends (stems do). Close runs merge into one double, final or repeat barline. This is stricter than the shelved counter in `docs/ideas/measure-count-completeness.md`, and on the pages checked by eye it finds every bar.
3. **Multi-bar rests.** A thick bar on the middle line covering much of the bar. Its count is read with PaddleOCR on just the space above it.
4. **Bar numbers.** Boxed numbers ("11", "23") and rehearsal letters are found with the existing frame finder (`findEnclosedGlyphCandidates`) and read with PaddleOCR. Only numbers that 3+ parts agree on are trusted; letters are dropped when the piece prints numbers (the segno and coda signs read as "J").
5. **Solve the numbering.** Between two trusted numbers the bar count is exact (35 - 23 = 12). When the count disagrees and the span has a multi-bar rest, the rest count was misread: solve it. When there are too many pieces, merge the narrowest pair (a false barline split a bar). After the last number, every part must end on the same bar as most parts.
6. **Clef and key.** All lines of a part start with the same clef and key, so the header is the widest prefix two line pairs share. It is stripped from bars that started a line and drawn once at the start of each score system.
7. **Layout.** All parts in one system per A4 page, ordered by `INSTRUMENT_GROUPS`. Column width = the widest part's bar; narrower bars are stretched up to 1.4× so beats roughly line up. Each bar of a multi-bar rest becomes an empty bar with a whole rest. Barlines run through each instrument family.
8. **Booklet.** Pages are padded to a multiple of 4 and imposed for saddle-stitch: print double-sided, flip on the short edge, fold. `booklet-A3.pdf` gives A4 pages, `booklet-A4.pdf` gives A5 pages.

Runs in ~85 s for 23 parts on a laptop, all local (no VLM calls).

To check detection by eye: `npx tsx scripts/spike-director-score/try-detect.mts <page.png>...` writes `<page>.overlay.png` with staves (blue), bars (red, numbered) and multi-bar rests (orange). `main.mts` writes the same overlays for every part to `<outDir>/debug/`. Cleaned pages are public at `files.cleaned_blob_url`.

## Page size

With 21 parts in one system, the staff is 5.1 mm tall on an A4 page: normal for a printed full score. On A5 (A4 sheet folded) the same page is scaled to 71%, giving 3.6 mm staves. That is readable up close but small on a music stand. For A5 the better layout is fewer parts per system (for example only the parts that play in that passage, or two systems per spread), which the spike does not do yet.

## Known gaps

- **Same label, different part.** "Percussion 1" in this set is two pages that are really two parts (drum set and another). The spike counts 140 bars and leaves it out. Same for Baritone, where a rest count was misread too far off to solve. Both show up in `report.txt`; a product version would ask the director.
- **Bars with no printed number nearby.** Correction only works between trusted numbers. A piece with no boxed numbers and no rehearsal letters falls back to plain counting, which drifts when a rest count is misread.
- **Cosmetic.** Text above a staff ("Straight 8ths", "Driving") bleeds into the row above or is cut off, some header crops catch the first note, stretched bars make note heads wider. Tempo text and rehearsal boxes are not reprinted at the top of the system.
- **Non-5-line staves.** Percussion on a 1- or 2-line staff is not detected.
- **Tested on one set**, one publisher. Needs at least two more sets (another publisher, rehearsal letters instead of numbers, multi-page parts) before trusting it.
- **Copyright.** A score assembled from purchased parts is a new copy of the publisher's work. Fine for the ensemble's own use in many cases, but it should be the director's explicit action, not something synced to the archive automatically.

## Suggested shape if we build it

- A "Lag partitur" action on an approved set, producing a PDF the director downloads (no sync). Fits the *PDF export* item in `docs/use-cases.md`, *Future considerations*.
- Run it as a background job, cache per-page bar geometry (it is a pure function of the cleaned image), and show the per-part report so the director can see which parts are left out and why.
- Let the director pick paper (A3 → A4 pages, A4 → A5 pages) and which parts to include.
- Move detection into `packages/core` (it is pure pixels plus the OCR provider); keep rendering and PDF in the web app next to `pdf-assemble.ts`.

Re-typesetting the music through OMR (MusicXML + an engraver) was considered and rejected for now: note-level errors on every page. The second reason given here before, that the good open-source engines (Audiveris, homr) are AGPL, no longer holds: the repo itself became AGPL-3.0 (2026-12-05) and the dependency policy allows AGPL since 2026-12-10. A later spike with homr, and what notes as data could do for both directions on this page, is in `musicxml-omr.md`.

## The other way: parts from a score

Some sets arrive as a score only (a PDF bought from Noteservice, for example), but the archive is organized per voice. Cutting the parts out of the score is **easier** than building a score: the score already lines the bars up, so there is no bar-numbering puzzle.

Spike on *Bruremarsj fra Lødingen* (Noteservice PDF, 13 score pages, 28 staves, 82 bars): `apps/web/scripts/spike-director-score/score-to-parts.mts <outDir> <page.png>...` produced all 28 parts as A4 PDFs in about 2 minutes, all local.

How it works:

1. **Staves** with the same detector as above. Every page of this score has the same 28 staves, so staff N is always the same instrument.
2. **Barlines** are columns that cross the full height of at least 60% of the staves in the system. Much more robust than barlines in a single part, since note stems never line up across 28 staves.
3. **Instrument names** are OCR'd from the left margin of the first page ("Trumpet in B♭ 1", with typos like "Heen in F 1" that the parser's name matching would fix).
4. **Cutting.** Each staff owns the space halfway to its neighbours, so dynamics and text below a staff stay with it. The clef and key at the start of each score page are cut off; the part draws its own clef and key (found the same way as above: the prefix the same staff shares on two pages).
5. **Empty bars** hold only staff lines and a whole rest. Low-res scans draw staff lines thick and blurred, so emptiness is measured as ink above the per-column baseline of a lines-only column. Runs of empty bars become one multi-bar rest with its count, broken at rehearsal marks.
6. **Layout.** A4 portrait, 7 mm staves, bars at natural width justified to the line, bar number at each line start, multi-page parts.

The parts read like real parts: right bars, rests, dynamics, solo text, key change carried into the bar.

Known gaps:

- **Resolution.** This PDF holds 892 px wide images (about 108 dpi), so a part staff is enlarged about 6× and looks soft. A 300 dpi score would be about 3× sharper.
- **Key or time changes** after the first page: the line start still draws the old key. Needs a header per section, not one per part.
- **Text over the top staff only** (rehearsal marks, tempo, "D.S.") belongs to every part but is cut away from the rest. Box frames are too small at this resolution for the frame finder. Needs reading the top band once and redrawing it in each part.
- **Condensed scores** that hide resting staves on some pages: staff N is no longer the same instrument. Needs label OCR on every system (labels are abbreviations there).
- **Shared staves** ("Fl. 1/2", "a2", divisi): an image cannot be split into two players. Both get the shared staff, which is what many publishers print anyway.
- **Concert-pitch (C) scores** would need transposing, which images cannot do (only OMR could, see `musicxml-omr.md`). This score is transposed (B♭ clarinets in G), which is the common case for wind band.
- **Page turns and cues** are not planned for.
- **Licence.** This Noteservice PDF says the band may print and copy parts for its own members, so this use is allowed for it. Other publishers differ.

Product fit: a set that has only a score gets "Lag stemmer", which writes the parts as instrument pages into the same note set. From there the normal pipeline names, checks and syncs them to Styreportalen, voice by voice.
