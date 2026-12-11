# The info sheet of a flex series is no parts list and no song

Status: done
Date: 2026-12-11

## Why

Some publishers print music for bands of any size: each numbered part (1 to 7, or 1 to
4) can be played by several instruments. With it comes a sheet about the series, with
a chart of which instruments *may* play each part. We read that sheet wrong in two ways:

- **As a song.** Its largest line is "FLEX-7", so three such sheets became a note set
  named *Flex-7*. They belong to *Pie Jesu* and *Fra Jul i Blåfjell*, each scanned
  between that song's cover and its parts.
- **As a list of parts the set must have.** The *Flex-7* set says 26 voices are missing.
  In their right songs the sheets would still give *Pie Jesu* 6 false missing voices and
  *Fra Jul i Blåfjell* 1. Without the sheets both songs have none.

## What changes

- Notegruva recognizes the sheet. It stays in the set as an overview page, so the
  director can still read it, but no voice is expected because of it.
- The name of the series is never taken as the title of the sheet. The sheet goes with
  the pages scanned around it, like any page with no title.

A page is such a sheet when all of this holds: it prints part numbers 1, 2, 3 and 4 (or
more), it has a line that names a flex series ("Flex 7 - Septet Series", "Flex 4 Serie"),
it has the word "Instrumentation" over its chart (a score has not), and it has fewer than
three lines that open with a copy count.

### How safe is it?

Tried on the stored text of all 7,263 pages: it picks 4 pages, and all 4 are such sheets
(three Flex-7, one Flex 4). It leaves alone the two Hal Leonard *Flex-Band* lists. They also
group instruments under "Part 1" to "Part 5", but they count real printed sheets ("8 -
Flute"), so a missing line there is a missing sheet.

Sorting the two batches again with the sheets' titles taken away puts both *Fra Jul i
Blåfjell* sheets in their song. The *Pie Jesu* sheet then follows its cover, which is itself
sorted into *Quinque* because its title is misread. This change does not fix that cover.

These numbers come from a trial on stored text, not from finished code. The build replays
the real code on the same pages before anything is merged.

## Out of scope

- Keeping the part number of a flex sheet, and a check that every part is there. That is the
  next change, `flex-parts`. It also handles "Super Part" and "Soloist" sheets.
- The help text beside the voice list. A set whose only overview page is such a sheet says
  "Ingen stemmer i oversikten", as it does today for an overview page we cannot read.
- Sets already sorted. They are fixed by hand, or by a new analysis.

## Decisions

- 2026-12-11: approved by the owner. The sheet stays visible as an overview page, so the
  director can still read it.
- 2026-12-11, during the build: one sheet's largest "line" is a whole paragraph about the
  series. Such a title is dropped too, or it could name a song.

## Result

Replayed with the finished code on 2026-12-11. Parser: 4 of 7,263 stored pages change, the
four sheets. Grouping: 2 of 37 stored batches change. Both *Fra Jul i Blåfjell* sheets join
their song, and the *Pie Jesu* sheet leaves the unsorted pages for *Quinque*, as expected.
