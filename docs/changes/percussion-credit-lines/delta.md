# Delta: A credit line names no part

The text to add, change or remove in the two source-of-truth documents. One
entry per section touched. Name the section by its heading. Write the text as it
will stand in the document.

`docs/use-cases.md` is not touched: it says nothing a reader would get wrong.

## docs/spec/ocr-and-images.md

### Added: two paragraphs under *Text parsing pipeline*, after the paragraph on `isNarrativeLine`

A line that credits the writer of one section's music names no part. A piece for
a marching drumline prints "Percussion by TONY McCUTCHEN" or "Perc. arr. by NICK
ANGELIS" under the arranger, on the first page of every part. `isSectionCredit`
(`instruments.ts`) reads a line as such a credit when the first instrument name
on it is followed by "by" or "av" and a name; "arr.", "arranged" or "arrangert"
may stand in between, and OCR's "bv" and a name glued to the word ("byWILL RAPP")
count. The matcher skips the line in both texts it reads, the header text and
the unfiltered lines, and the line still counts as used, so it is never the
page's title. The credit phase cannot do this: it sees only the header text,
and the unfiltered lines usually decide the label ("Perc. arr. by ..." was a
credit there and a label all the same). The name in the credit is not stored.
Read as a label, the line made every percussion part of *Uprising* the voice
"Percussion 1": on a percussion page the "Percussion" entry wins over "Snare" or
"Cymbals" (*Analyze*, *Percussion part pages*). Voice dedupe then hid 7 of its
parts, and 2 of *Crazy train*, behind other parts (2026-12-10). On the 7,024
pages stored that day the line stands on pages of three pieces, always for
percussion. Skipping it, with the names below, changes the label of 21 pages,
all percussion parts of those pieces.

The dictionary knows the parts of a drumline by the names publishers print.
"Quad Toms", "Quint Toms" and "Tri-Toms" are `tenor drums` (three to five small
drums that one player carries; section *Slagverk*), and "Synth" is `synthesizer`
(section *Annet*, like piano). Only names seen as a page's own label are
aliases: "Tenor Drum" and a bare "Toms" stand as equipment notes inside the
music on many pages. Without these names a "Quint Toms" page names no part once
its credit line is skipped, and is read as a cover.

### Changed: *Text parsing pipeline*, the paragraph on whole-word aliases

Was:

> A few short aliases are also the start of ordinary words, and those match only as whole words (`WHOLE_WORD_ALIASES` in `instruments.ts`): "kor" (choir) in "korpsbesetning", "hom" (OCR's misread of "Horn") in "Home", and "sang" (song) in "Sangen".

Becomes:

> A few short aliases are also the start of ordinary words, and those match only as whole words (`WHOLE_WORD_ALIASES` in `instruments.ts`): "kor" (choir) in "korpsbesetning", "hom" (OCR's misread of "Horn") in "Home", "sang" (song) in "Sangen", and "synth" in "synthetic".

## docs/spec/processing-pipeline.md

### Changed: *Analyze*, the point **Percussion part pages**

Was:

> On such a page, `pickPageInstrument` assigns the "Percussion N" umbrella entry (not the first-matched equipment name) as the page's instrument.

Becomes:

> On such a page, `pickPageInstrument` assigns the "Percussion N" umbrella entry (not the first-matched equipment name) as the page's instrument. The umbrella is always a label: a credit line ("Percussion by ...") is never an entry (`isSectionCredit`, `docs/spec/ocr-and-images.md`, *Text parsing pipeline*), so a drumline page labelled "Snare" or "Cymbals" keeps that name.

### Changed: *Dedupe*, the point **Different part lines are different parts**

Was:

> Not covered: parts whose label is read from another line (a credit "Percussion by ..." read as the label hid 7 percussion parts in *Uprising*), and parts that print the same words and differ only in the notes.

Becomes:

> Not covered: parts that print the same words and differ only in the notes. Parts whose label was read from a credit line ("Percussion by ...", which hid 7 percussion parts in *Uprising*) are kept apart before dedupe: the parser no longer reads such a line as a label (`docs/spec/ocr-and-images.md`, *Text parsing pipeline*).
