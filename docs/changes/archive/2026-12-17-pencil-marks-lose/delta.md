# Delta: Pencil marks lose canonical

## docs/use-cases.md

### Added: a paragraph at the end of *Scans cut off by the scanner*, under *Workflow*

> The same holds for pencil. Players write on their parts (fingerings, breath marks, circled bars), and a band often has a clean copy of a part beside one that was written on. When two copies of a page are found and only one has pencil marks, the set shows the clean one, and that is the one sent to the archive. The written-on copy stays one of the page's versions. A copy that lacks part of the page (cut by the scanner or before it was scanned) still loses to a whole one with pencil, and a version a member picked always stays the one shown.

## docs/spec/processing-pipeline.md

### Added: a bullet after *Clipped copies lose canonical*, in the dedupe stage's canonical selection

> - **Copies with pencil marks lose canonical**: players write on their parts in pencil (fingerings, breath marks, circled bars), and a band often scans a clean copy of a part and a written-on copy of it. Each page is measured when it is stored: `measurePencil` (`packages/image/src/pencil.ts`, pure pixels, no model) scales the raw page (before cleaning, which may whiten light grey) to 1,700 px wide and counts the pixels of pencil strokes, stored as `files.pencil_marks`. Graphite scans a lighter grey (120 to 205) than printed ink (under 110), and the grey edge of printed ink always lies within 3 px of a black core, so a stroke is grey with no black near it, at least 12 px long and 15 px in size (specks of dust are not). A clean page measures 0 to about 50. After the clipped-copy rank, `preferCleanCopies` (`packages/core/src/pipeline/pencil-copy.ts`, pure) compares the copy in use with each other copy, head to head, and a copy that carries at least `PENCIL_MARGIN` (300) pixels less replaces it, the cleanest if several do. Only a copy that ranks the same on approval, the ignore tier, the OCR-quality key and the scanner cut, and is not clipped against the copy in use (`lettersGained` of `CLIPPED_MARGIN` or more), may take the place: a missing part name matters more than marks on the music. It comes before *A copy a person placed stays in use* and scan order, and a page a person marked is settled by time and left alone. A copy that was not measured (`pencil_marks` null: a page stored before 2026-12-17 until `pnpm ops backfill-pencil-marks` reads it) takes no part. The copy that loses hands over its place and manual voice or category once, as a cut page does (`handOverPlace`, *A page hands over once*). On *Christmas Joy* (2026-12-17, 141 scans in 39 page groups), written-on copies in use measured 446 to 12,539 against 0 for a clean copy; the rule switched 4 pages (a clarinet 1, a flute 1 and two cornet 3 pages), and one page at 285 against 0 stayed. Voice dedupe ranks its primary the same way (*Expected instruments*, step 2).

### Changed: *Expected instruments and the overview-vs-scans reconciliation*, step 2

Was:

> clipped against the others (*Clipped copies lose canonical*), then the earliest by sort order.

Becomes:

> clipped against the others (*Clipped copies lose canonical*), then the one with less pencil (*Copies with pencil marks lose canonical*), then the earliest by sort order.

## docs/spec/storage-and-database.md

### Changed: *Schema*

Was:

> The hand-over to a new scan adds `handed_over_to_id` on `files`; see the same section.

Becomes:

> The hand-over to a new scan adds `handed_over_to_id` on `files`; see the same section. The pencil measure adds `pencil_marks` on `files` (pixels of pencil strokes on the raw page, null until measured); see *Processing pipeline* → *Dedupe*.
