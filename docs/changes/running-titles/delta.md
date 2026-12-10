# Delta: Running titles place a page

The text to add, change or remove in the two source-of-truth documents. One
entry per section touched. Name the section by its heading. Write the text as it
will stand in the document.

## docs/use-cases.md

### Changed: the paragraph "Notegruva also says where waiting pages may belong." (UC-7)

Was:

> a page with the same catalog number or order number as a page of a set, or that reads the set's title (and does not name another arranger), may belong there.

Becomes:

> a page with the same catalog number or order number as a page of a set, or that reads the set's title (and does not name another arranger), may belong there. The title also counts where a part prints it small, in the line at the top or bottom of the page beside the page number.

## docs/spec/batch-ingestion.md

### Changed: *Grouping*, step 1

Was:

> Load each done page's extract result and run the core parse stage (`executeParseStage`): a title, page type and arranger credits per page. Pure text work on stored OCR.

Becomes:

> Load each done page's extract result and run the core parse stage (`executeParseStage`): a title, page type and arranger credits per page, and the page's running titles (see *`groupPages`* → *Running titles*). Pure text work on stored OCR.

### Added: the paragraph **Running titles**, in *`groupPages`: segments and songs*, after **Store order numbers**

**Running titles** (2026-12-10). Many parts print the song's name on every page in a small line beside the page number ("Mambo - 2", "A Home Alone Christmas · 4"). On a page after the first it is often the only place the name stands, and the parser, which picks one title per page, rarely picks it. So each page also carries its running titles (`PageEvidence.runningTitles`): every OCR line whose centre lies in the top 10% of the page or below `FOOTER_BAND`, as printed and with a page number at its end removed, when `usableTitle` accepts it. A running title names a song when it `titlesMatch`es the song's name or one of its `matchingTitles`. It counts only when the page's running titles name exactly one song of the batch. Two songs named, or none, say nothing.

What it does:

- A loose page joins the song its running titles name (see **Loose pages**), and so does a page from an earlier batch (see **Pages from earlier batches**).
- A page that is in a song by scan order alone, with no title and no footer of its own for that song, leaves it for the song its running titles name.

What it never does: start a song, name a group, confirm a title page, cut a file into segments, or widen the span a run is placed by (`supportedSpan`). The line is small print, the text OCR is least sure of, so it is trusted only to point at a song the batch has found by other means.

Measured on six printer batches (`docs/ideas/grouping-by-music.md`): of 180 pages that sit in a set with no matching title and no catalog number, a running title named the page's own set for 78 and another set for none. With the page's own song taken out of the batch, it named another song for none.

### Changed: **Loose pages**, in *`groupPages`: segments and songs*

Was:

> After the batch is grouped, each loose page that itself reads a song's title or carries its footer joins that song, wherever in the batch the song was scanned.

Becomes:

> After the batch is grouped, each loose page that itself reads a song's title, names it by a running title or carries its footer joins that song, wherever in the batch the song was scanned.

### Added: a bullet in **Pages from earlier batches**, after the bullet "Or it joins a group **by catalog number**"

- Or it joins a group **by running title**: its running titles name exactly that group (see **Running titles**), and its own title names no other group.

### Changed: *Suggestions*, the bullet **The rule**

Was:

> or else whose parsed title `titlesMatch`es the set's title (`title`, or `ingest_title` before analysis names it) and names no other arranger (`arrangersConflict`).

Becomes:

> or else whose parsed title, or one of its running titles (*`groupPages`* → *Running titles*), `titlesMatch`es the set's title (`title`, or `ingest_title` before analysis names it) and names no other arranger (`arrangersConflict`). A running title counts only when the page's running titles match one set.
