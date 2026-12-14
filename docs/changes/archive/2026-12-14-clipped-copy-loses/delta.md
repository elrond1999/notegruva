# Delta: A clipped copy loses to a whole one

## docs/use-cases.md

### Changed: Scans cut off by the scanner

Was:

> When the same page is scanned again in the right format, the set shows the new scan, not the cut one, even when the cut one came first. The cut scan stays one of the page's versions.

Becomes:

> When the same page is scanned again in the right format, the set shows the new scan, not the cut one, even when the cut one came first. The cut scan stays one of the page's versions.
>
> The same holds for a copy that was cut before it was scanned: a photocopy whose edge cut through the part name or the title. The scanner sees nothing wrong, but when another copy of the page reads the same lines whole ("Highlights from Grease" where the cut copy reads "hlights from Grease"), the set shows the whole copy. A version a member picked always stays the one shown.

## docs/spec/processing-pipeline.md

### Added: Dedupe, after the bullet **Cut pages lose canonical**

> - **Clipped copies lose canonical**: a photocopy cut before scanning lies inside the scanner's frame, so it gets no `scan_cut`, but its header and footer lack letters that another copy of the page has ("hlights from Grease", "PAUL MURTH"). After the dedupe stage has grouped the copies of a page, `preferWholeCopies` (`packages/core/src/pipeline/clipped-copy.ts`, pure) compares the copy in use with each other copy, head to head (`lettersGained`), so a third copy cannot tip it. It reads only the lines in the top quarter and the bottom eighth of the page (`edgeLines`: title, part name, credits, footer), since OCR of the music between them differs on every scan. For each line of 8 characters or more it counts the letters missing at the start or the end against a line of the other copy that holds it whole and is at most 12 characters longer, minus what the other copy misses against it. Only a cut inside a word counts (letters on both sides of where the line stops) and only letters: OCR that drops a whole word or a number ("in tempo" against "5 in tempo") is noise. A copy that shows at least `CLIPPED_MARGIN` (4) letters more than the copy in use replaces it, the one that shows most if several do. The rank comes after approval, the ignore tier, the OCR-quality key and the scanner cut, and before *A copy a person placed stays in use* and scan order, so a member's pick and a whole rescan still win. The copy that loses hands over its place and manual voice or category once, as a cut page does (`handOverPlace`, *A page hands over once*). It is read from the stored `rawLines`, so a re-run gives the same pick. A replay of all production (2026-12-14) switched 7 pages in 3 sets, each a real cut ("MPANI" against "TIMPANI", "JOHN HIGGIN" against "JOHN HIGGINS (ASCAP)", "molto piu lent" against "molto piu lento poco"). On *Highlights From GREASE*, where one scan file held photocopies cut on the left, the owner had picked a version by hand on 9 pages: the rule makes the same pick on 5, and on the other 4 the cut copy lost only 0 to 3 letters of what OCR read, under the margin. Voice dedupe ranks its primary the same way (*Expected instruments*, step 2).

### Changed: Dedupe, the bullet **A copy a person placed stays in use**

Was:

> between copies that are otherwise equal (after the approval, instrument and cut keys)

Becomes:

> between copies that are otherwise equal (after the approval, instrument, cut and clipped keys)

### Changed: Expected instruments and the overview-vs-scans reconciliation, step 2

Was:

> The slot's primary (the page the set shows) is a page the scanner did not cut (`files.scan_cut` empty), then the earliest by sort order.

Becomes:

> The slot's primary (the page the set shows) is a page the scanner did not cut (`files.scan_cut` empty), then a copy whose text is not clipped against the others (*Clipped copies lose canonical*), then the earliest by sort order.

## docs/spec/batch-ingestion.md

### Changed: Scan check

Was:

> Both dedupe steps keep a page with `scan_cut` behind a copy without it (*Dedupe*, *Expected instruments*).

Becomes:

> Both dedupe steps keep a page with `scan_cut` behind a copy without it (*Dedupe*, *Expected instruments*). A copy cut before it was scanned is not marked here, since its sheet lies inside the frame; the dedupe steps find it by its clipped text instead (*Dedupe*, *Clipped copies lose canonical*).
