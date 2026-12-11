# Delta: the back of a sheet follows its front, and Junior parts are their own

## docs/use-cases.md

### Changed: the page types (the line *Instrument*)

Was:

> solo arrangements print both.

Becomes:

> solo arrangements print both. A junior part ("Junior Flute"), an easier version some publishers print beside the ordinary parts, is its own voice too, *junior*.

### Changed: *Pages with no voice are a warning, not a stage*

Was:

> ("LARINET 3" is Clarinet 3); when too little is left to tell, the page waits.

Becomes:

> ("LARINET 3" is Clarinet 3); when too little is left to tell, the page waits. The back of a sheet often prints neither the title nor the part. It gets the part on the front of its sheet when the whole file was scanned that way, with the title on one side of every sheet. If one sheet in the file breaks that pattern, the backs wait.

## docs/spec/processing-pipeline.md

### Added: Analyze, after the point *A label cut at the left edge*

- **The back of a sheet**: many editions print the title and the part on the first page only, so page 2 of every part had no voice (16 pages of one set on 2026-12-10). In a two-sided scan the two sides of a sheet are PDF pages (1,2), (3,4) and so on, kept as `files.source_id` and `source_page_number`. `sheetBackParts` (`packages/core`) gives a page with no title and no label of its own the part of the other side. The front is the side that prints the set's title, not the side that names a part, since words in the music can look like a label. The front may be a hidden copy: its part still counts. The rule holds for a whole file or not at all. The file needs at least 3 sheets with exactly one titled side, and none of these: a sheet with a title on both sides or on neither, or a back whose own label names another part than its front. Covers, instrument lists and score pages are left out, and so is a sheet cut into several parts. Without that limit the rule is wrong half the time: over all stored scans, two named sides of a sheet name the same part 445 times and different parts 495 times, because many files hold two parts on one sheet or start one page off. With the limit, 21 files qualify and the back's own label agrees with the front 50 times of 50. It runs after the page labels are read and before voice dedupe. When a person put the front on a voice, the back follows that voice, and a side a person placed never counts as a sheet that breaks the pattern. The back is filed as page 2 of the part, so voice dedupe never takes the two sides for scans of one page. A page a person placed, or took off its voice, is never touched.

### Changed: Analyze, *Other parts named in the music*

Was:

> or after "with" / "w/" ("57 Solo w/Clarinets", "Bb Trumpet Solo with Concert Band") names a part that is cued or plays along, never the page's own.

Becomes:

> after "with" / "w/" ("57 Solo w/Clarinets", "Bb Trumpet Solo with Concert Band") or after the French "à déf." ("à déf. Picc.": play this when there is no piccolo) names a part that is cued or plays along, never the page's own.

### Changed: Analyze, *Keys the label prints*

Was:

> every form is read ("B♭ Bass B.C.", "Bh Bass" and "B Bass" are all the Bb tuba; before 2026-11-20 the first two had no part).

Becomes:

> every form is read ("B♭ Bass B.C.", "Bh Bass" and "B Bass" are all the Bb tuba; before 2026-11-20 the first two had no part). "C Bass" is the tuba in C, the singular of "C Basses"; "C Bass Clarinet" stays the bass clarinet.

### Changed: Analyze, *Instrument detection*

Was:

> A voice number wins over the word ("Solo/1st Cornet" is voice 1), and "soli" (a section marking) is not "solo".

Becomes:

> A voice number wins over the word ("Solo/1st Cornet" is voice 1), and "soli" (a section marking) is not "solo". A label that says "Junior" ("Junior Flute", "Junior Bb Clarinet") is the **junior voice**, stored as its own reserved voice number (`JUNIOR_VOICE`), which sorts after the numbered voices. It is an easier part printed beside the ordinary ones, and read as voice 1 it hid the real 1st Flute of *Chicken Run* as a copy (2026-12-10). Headings show it as "flute junior", Styreportalen file names as "… junior", library paths as `flute-junior`.
