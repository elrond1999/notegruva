# Delta: Running titles place a page

The text to add, change or remove in the two source-of-truth documents. One
entry per section touched. Name the section by its heading. Write the text as it
will stand in the document.

## docs/use-cases.md

### Changed: the paragraph "Notegruva also says where waiting pages may belong." (UC-7)

Was:

> a page with the same catalog number or order number as a page of a set, or that reads the set's title (and does not name another arranger), may belong there.

Becomes:

> a page with the same catalog number or order number as a page of a set, or that reads the set's title (and does not name another arranger), may belong there. The title also counts where a part prints it small, in the line at the top or bottom of the page beside the page number ("Mambo - 2").

## docs/spec/batch-ingestion.md

### Changed: *Grouping*, step 1

Was:

> Load each done page's extract result and run the core parse stage (`executeParseStage`): a title, page type and arranger credits per page. Pure text work on stored OCR.

Becomes:

> Load each done page's extract result and run the core parse stage (`executeParseStage`): a title, page type and arranger credits per page, and the page's running titles (see *`groupPages`* → *Running titles*). Pure text work on stored OCR.

### Added: the paragraph **Running titles**, in *`groupPages`: segments and songs*, after **Store order numbers**

**Running titles** (2026-12-10). Many parts print the song's name on every page in a small line beside the page number ("Mambo - 2", "2 - Mambo", "A Home Alone Christmas · 4"). On a page after the first it is often the only place the name stands, and the parser, which picks one title per page, rarely picks it. So each page also carries its running titles (`PageEvidence.runningTitles`, read by `runningTitles` in core): every OCR line whose centre lies in the top 10% of the page (`HEADER_BAND`) or below `FOOTER_BAND` and that prints a page number at its start or end, as printed with the number removed, when `usableTitle` accepts what is left. The page number is what tells this line from the others at the edge of a page (a playing instruction over the first staff, a heading the parser did not pick): a line without one is no running title.

A running title names a song when it `titlesMatch`es the song's name and prints the same numbers (`sameNumbers`: "Flexibility 3" is not "Flexibility 1", though one letter in five may differ). A song here is a group with a name: a strong title, or the batch's title hint. Only the name counts, not every title the group is matched by (`matchingTitles`): those can hold a title that two stray pages inside the group agree on, and a running title must not carry more pages after them. It counts only when the page's running titles name exactly one song of the batch. Two songs named, or none, say nothing. Nor does it count when the page's own title names another song, when the page credits another arranger than the song (`arrangersConflict`), or when its footer says another piece (`fingerprintsConflict`).

What it does, in a pass after the batch is grouped and the loose pages are placed:

- A loose page, or a page of a group that is no song, joins the song its running titles name. So does a page from an earlier batch that neither its title nor a catalog number placed (see **Pages from earlier batches**).
- A page that is in a song by scan order alone, with no title and no footer of its own for that song, leaves it for the song its running titles name. What it added to the song it leaves (a title weight, a footer, an arranger) leaves with it.

The page joins without speaking: its own title, credit and footer are not added to what the song is matched by, so a page placed by small print never ties another page to the song.

What it never does: start a song, name a group, confirm a title page, cut a file into segments, or widen the span a run is placed by (`supportedSpan`). The line is small print, the text OCR is least sure of, so it is trusted only to point at a song the batch has found by other means.

Measured on six printer batches (`docs/ideas/grouping-by-music.md`): of 180 pages that sit in a set with no matching title and no catalog number, a running title named the page's own set for 78 and another set for none. With the page's own song taken out of the batch, it named another song for none.

Replayed on 33 batches (6,888 pages, 2026-12-10): 84 pages change group, each to the song its running title prints. 42 were unsorted (*A Home Alone Christmas* 15, *It's Beginning to Look Like Christmas* 14, *The Polar Express* 4, *The Hunchback of Notre Dame* 4, *Highlights from Frozen* 2, three other songs 1 each). 42 leave a group that scan order had put them in: 34 pages of *Celtic Ritual* leave a group named after a playing instruction ("(stagger breathing)"), 7 pages of *The Hunchback of Notre Dame* a group named after its movement "Hellfire", and one *TVs Julafton* page the *Polar Express* group. Of 313 pages that an earlier batch had left unsorted, 21 join a song. No other page moves. Tried first and dropped: every line in the two bands, with or without a page number. It moved 134 pages, some wrongly: a playing instruction read at the top of a page took it out of its song, and exercise headings ("Flexibility 3") joined another exercise.

### Changed: **Loose pages**, in *`groupPages`: segments and songs*

Was:

> After the batch is grouped, each loose page that itself reads a song's title or carries its footer joins that song, wherever in the batch the song was scanned.

Becomes:

> After the batch is grouped, each loose page that itself reads a song's title or carries its footer joins that song, wherever in the batch the song was scanned. A loose page that only names a song by a running title joins it after that, without speaking (see **Running titles**).

### Added: a bullet in **Pages from earlier batches**, after the bullet "Or it joins a group **by catalog number**"

- Or, when neither places it, it joins a group **by running title**: its running titles name exactly that group (see **Running titles**), and its own title names no other group. It joins without speaking, as a page of the batch does.

### Changed: *Suggestions*, the bullet **The rule**

Was:

> or else whose parsed title `titlesMatch`es the set's title (`title`, or `ingest_title` before analysis names it) and names no other arranger (`arrangersConflict`).

Becomes:

> or else whose parsed title, or one of its running titles (*`groupPages`* → *Running titles*), `titlesMatch`es the set's title (`title`, or `ingest_title` before analysis names it) and names no other arranger (`arrangersConflict`). A running title counts only when the parsed title names no set, when the page's running titles match one set, and when its numbers are the set's title's (`sameNumbers`).
