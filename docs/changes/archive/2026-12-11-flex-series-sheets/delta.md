# Delta: the info sheet of a flex series is no parts list and no song

## docs/use-cases.md

### Changed: *Page types* (the line *Overview*)

Was:

> It tells Notegruva which voices the set should have.

Becomes:

> It tells Notegruva which voices the set should have. The info sheet of a flex series ("Flex-7") is an overview too, but no such list: its chart says which instruments may play each numbered part, not which sheets the set holds. No voice is missing because of it, and the name of the series is never the name of a song.

## docs/spec/processing-pipeline.md

### Added: *Score pages and instrument lists*, after the point *A flex score*

- **The info sheet of a flex series** describes the series and charts which instruments may play each part ("Part 2 / 2. Clarinet, 3. Alto Saxophone"). `seriesSheet` is true when the page prints the part numbers 1, 2, 3 and 4 (or more), has a line that names a flex series ("Flex 7 - Septet Series", "Flex 4 Serie"), prints an instrument list's heading ("Instrumentation"), and has fewer than three lines that open with a copy count. The heading is what tells it from a flex score: the layout does not, since the chart's part numbers and names can stand down the left margin like staff labels. Such a page is `overview`, and the parser drops the instruments it names, as it does for a flex score, so it adds nothing to the expected voices. It is no instrument list either: in a set with no real list, score pages still give the expected voices (`hasInstrumentList` leaves it out). A title that names the series is dropped: the bare name ("FLEX-7"), or a paragraph about the series that OCR read as one tall line. Another title on the page is kept, since a sheet may print the song's. The copy counts tell it from a real list grouped the same way: Hal Leonard's *Flex-Band* lists print "8 - Flute" under "Part 1", and those lines are sheets the set holds. On 2026-12-11 the test hit 4 of 7,263 stored pages, all of them such sheets.

## docs/spec/batch-ingestion.md

### Changed: *Title pages and weight*

Was:

> A **title page** is an overview page, or a cover page that also carries a credit.

Becomes:

> A **title page** is an overview page, or a cover page that also carries a credit. (The info sheet of a flex series is an overview page with no title, see *Score pages and instrument lists*, so it names no song and follows the pages around it.)
