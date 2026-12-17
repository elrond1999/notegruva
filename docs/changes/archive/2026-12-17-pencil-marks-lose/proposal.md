# Pencil marks lose canonical

Status: done
Date: 2026-12-16

## Why

Players write on their parts in pencil: fingerings, breath marks, circled bars, cuts. A band that scans its binders often has two copies of one part, one clean and one written on. Today Notegruva may show the written-on copy as the page in use, and that is the copy that goes to the archive. On *Christmas Joy* (2026-12-16) many pages carry pencil drawings.

## What changes

When two copies of the same page are found (the dedupe stage pairs them, as today), the copy with no pencil marks is the one shown and sent to the archive. The copy with marks stays one of the page's versions, as a cut or clipped copy does.

The rank comes after the rules that say a copy lacks something (scanner cut, clipped text), since a missing part name or staff matters more than marks on the music. It comes before *A copy a person placed stays in use* and scan order. A version a member approved still wins, as with every other rank. Voice dedupe ranks its primary the same way.

A page with pencil marks and no clean copy is shown as it is. Nothing is erased from a page.

## Out of scope

- Removing pencil marks from an image.
- Telling the director that a page has marks, or asking for a clean scan.
- Any change when only one copy of a page exists.

## Decisions

- Pencil is detected on our own machines, from the pixels, never by sending the page to an AI model (*Real pages never go to an AI model*, 2026-12-16).
- The rank sits after the clipped-copy rank: a whole copy with pencil beats a clipped clean copy (2026-12-16).
- How pencil is told from print is settled by a spike on the set during the build, and its numbers (the measure and the margin) go into the delta then (owner, 2026-12-16).
- Spike (2026-12-17, *Christmas Joy*, 141 scans in 39 page groups, pixel statistics only, no page opened): every scan had 0 coloured pixels, so the scans are grey and pencil is told by its shade alone. Grey ink with no black ink within 3 px, in strokes of 12 px or more, scores 0 to about 50 on a clean page and 446 to 12,539 on the written-on copies in use. `PENCIL_MARGIN` is 300: it switches 4 pages and leaves one page at 285 against 0 as it is. Measuring takes about 0.15 s a page.
- The measure is stored per page (`files.pencil_marks`) rather than computed during dedupe: dedupe reads no images, and a re-run then gives the same pick (2026-12-17).
- Pages stored before the column are measured by `pnpm ops backfill-pencil-marks` after the deploy; until then an old page takes no part in the rank (2026-12-17).
- A copy with pencil marks that a member approved still wins, like every other rank, since the member chose it (owner, 2026-12-16).

## Open questions

None.
