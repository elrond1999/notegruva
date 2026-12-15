# Delta: Song books: page order and missing songs

The text to add, change or remove in the two source-of-truth documents. Each
entry says which step it belongs to. The steps are the build order: one PR
holds both and folds in every entry.

## docs/use-cases.md

### Added (step 1): a new section "Song books", under *Page types*, after *Flex sets*

> ### Song books
>
> A song book is a set where each part page holds several short songs, each under a numbered heading ("5. Stille Nacht", "17. We Wish You A Merry Christmas"). "18 Christmas Songs" is one: 18 songs on 11 pages for every part. A suite that numbers its movements the same way ("2. Andante") is read the same way.
>
> - **The pages of a voice follow the song numbers.** A song book prints no page numbers, every page starts a new song with its own title and arranger, and the only numbers in the music are tempo marks. So the usual signs of page order say nothing. The song number is what a musician turns to, and the page with the lowest song number comes first. A printed page number still wins where there is one.

### Added (step 2): Song books, a second bullet

> - **A voice that lacks songs says so.** Every voice of a song book holds the same songs. When a voice does not have a song the other voices have, its row says which: "kan mangle sang 1 til 16". Notegruva says it when two or more songs in a row are gone, or when the one song gone starts a page in the other voices. A single number gone from the middle of a page is taken as a heading that was not read. The score is not checked this way. A part that leaves out a song it rests in gets the warning too, and can be uploaded as it is.

### Changed (step 2): Workflow, *4. Review and organize*, the voice table

Was:

> its status ("Mangler", "Trenger ny skann: side 2", "kan mangle sider", "Ikke gjennomgått", "1 av 3 sider godkjent", "✓ Godkjent")

Becomes:

> its status ("Mangler", "Trenger ny skann: side 2", "kan mangle sider", "kan mangle sang 1 til 16", "Ikke gjennomgått", "1 av 3 sider godkjent", "✓ Godkjent")

### Added (step 2): UC-4, after the paragraph that starts "The warning only fires when both signals point that way"

> In a song book the warning also reads the song numbers: a voice that lacks songs the other voices have says which ones ("kan mangle sang 1 til 16", see *Page types* → *Song books*). It counts under the same chip, **Kan mangle sider**.

## docs/spec/note-set-status.md

### Changed (step 1): Page order within a voice, the function that holds the rules

Was:

> One function holds them, `comparePagesInPart` / `sortPagesInPart` in `apps/web/src/lib/page-order.ts`, and every list of a part's pages uses it: the voice table, "Ukategorisert" and the page viewer's strip.

Becomes:

> One function holds them, `sortPagesInPart` in `apps/web/src/lib/page-order.ts`, and every list of a part's pages uses it: the voice table, "Ukategorisert" and the page viewer's strip (which also places an ignored page in its voice with it). It takes the whole voice, not two pages at a time: see *Rules only some pages can answer* below.

### Changed (step 1): Page order within a voice, rules 3 to 6 of the list

Was:

> 3. **The first page.** The page prints the piece's credits ("Arranged by ...") or a copyright line in its footer (`hasCopyrightFooter`). Such a page comes before one that prints neither. A publisher that prints the copyright line on every page makes this rule say nothing for that part, which is safe.
> 4. **Bar numbers in the music.** `barNumberHint` takes the middle one (median) of the numbers from 10 to 400 that OCR read between the header and the footer. It rises from page to page of a part. It is a sort value, not a bar number to show: OCR also reads rest counts and tempo marks.
> 5. **The lowest rehearsal letter** on the page (`clean_analysis.rehearsalMarks`).
> 6. **Scan order** (`files.sort_order`).

Becomes:

> 3. **Song numbers.** In a song book every part page starts one or more songs under a numbered heading ("5. Stille Nacht"), and the numbers rise through the part. The page whose lowest song number is lower comes first. The rule orders a voice only when three or more of its pages read a song number and they start with three different numbers. For any other voice it says nothing. See *Song numbers* below.
> 4. **The first page.** The page prints the piece's credits ("Arranged by ...") or a copyright line in its footer (`hasCopyrightFooter`). Such a page comes before one that prints neither. A publisher that prints the copyright line on every page makes this rule say nothing for that part, which is safe. So does a song book, where every page starts a song with its own credits.
> 5. **Bar numbers in the music.** `barNumberHint` takes the middle one (median) of the numbers from 10 to 400 that OCR read between the header and the footer. It rises from page to page of a part. It is a sort value, not a bar number to show: OCR also reads rest counts. A number after "=" is a tempo mark and is left out, with or without a space ("=92", "= 92", "Andante = 84"): OCR loses the note sign before the "=" and often reads a space after it.
> 6. **The lowest rehearsal letter** on the page (`clean_analysis.rehearsalMarks`).
> 7. **Scan order** (`files.sort_order`).

### Changed (step 1): Page order within a voice, "Two rules that differ in what they may do"

Was:

> A lone margin number, the first-page sign and the bar numbers only order pages.

Becomes:

> A lone margin number, the first-page sign and the bar numbers only order pages. The song numbers order pages too, and never become a page number.

Was:

> `files.clean_analysis.pageOrder` = `{ page?, first?, bar?, manual? }`

Becomes:

> `files.clean_analysis.pageOrder` = `{ page?, songs?, first?, bar?, manual? }` (`songs` is every song number read on the page, lowest first)

Was:

> A page analyzed before 2026-11-12 has none and sorts by rules 2 (label only), 5 and 6 until the set is analyzed again ("Kjør på nytt → Analyse").

Becomes:

> A page analyzed before 2026-11-12 has none and sorts by rules 2 (label only), 6 and 7 until the set is analyzed again ("Kjør på nytt → Analyse"). A page analyzed before song numbers were read has no `songs`, and its `bar` may still hold a tempo mark, until then. The headings are in the page's stored `rawLines`, so that analysis needs no new OCR.

### Added (step 1): Page order within a voice, after the two bullets of "Two rules that differ in what they may do"

> **Song numbers.** `songNumbers` (`packages/parser/src/movement.ts`) reads them from the page's `rawLines`. A line is a song heading when it has the shape of a numbered movement title (`movementNumber`: a number from 1 to 99, a full stop and a name; "17. mai" is a date, "8. Deck The Halls" is not) and:
>
> - the name starts with a capital letter, and a zero that OCR read for a capital O counts ("16. 0 Tannenbaum");
> - the name holds a word of four letters or more and does not open with a word of the music (`MARKING_WORDS` in `packages/parser/src/footer.ts`: "1. Solo p sub.", "2. Play 83");
> - the name does not open with an instrument's name ("3. Bass Clarinet" and "2. Oboe" are part labels; "7. Jingle Bells" is a title and counts);
> - the line is above the footer band.
>
> This is stricter than the numbered titles that keep two scans apart (*Stage details*, **Different numbered titles are different pages**): that rule only ever keeps pages apart, this one moves them. Roman numerals ("IV Another Kind of Harmony") are not read, since "Horn I" and "Part III" have the same shape. A suite's numbered movements ("2. Andante", "3. Waltz") pass, and their numbers rise through the part as well. The numbers are stored on every page that reads one, in any set. The three-page test is made by `sortPagesInPart` on the voice as it is shown, so a page moved to another voice needs no new analysis.
>
> **Rules only some pages can answer.** Every page has a page number (none counts as 1), a first-page sign (yes or no), a lowest letter (none sorts first) and a scan position. A song number and a bar number are read on some pages only, and `sortPagesInPart` fills the gaps in two ways. A page with no song number takes the number of the page scanned before it in the voice (0 when it comes first), so a page that only ends a song, with no heading and no credits of its own, stays right after the page it was scanned after. For the bar numbers, the pages the stronger rules leave tied are first ordered by the weaker rules, then the pages with a bar number are sorted by it within the places they hold, and a page without one does not move. Either way the result is one order whatever order the pages came in. Before this, the rules were compared two pages at a time, and a pair with one bar number missing fell through to the letters and scan order. With three pages that can go in a circle: 8 of 197 voices with three pages or more did on 2026-12-15.
>
> Measured on 2026-12-15 on the stored OCR text of all 125 done sets (2,684 part pages). Song numbers: 10 voices pass the three-page test, all in two song books. In "18 Christmas Songs" (no page numbers, tempo marks as the only numbers in the music) 8 of 9 voices were shown sorted by tempo; by song number all 440 page pairs agree with scan order. In "12 Easy Christmas Songs" one voice changes, and in another the song numbers put a page that came in a later upload before the two scanned first, which is right. A number is read on 96 of 96 part pages of the two sets. Tempo marks: they were in the bar number of 331 pages in 24 sets, and a march had its first page behind page 2 in two voices, sorted there by its tempo ("= 116"). On the 831 pairs of pages of one voice whose order is known from a printed page number, ordered without that number and with the signs read fresh from the stored text, the rules compared two pages at a time put 791 right and 40 wrong, with or without tempo marks. The rules now put 794 right and 37 wrong (scan order alone 615 and 216).

### Added (step 2): a new section "Missing songs in a song book", after *Page order within a voice*

> ### Missing songs in a song book
>
> Every voice of a song book holds the same songs, so the song numbers of *Page order within a voice* (`clean_analysis.pageOrder.songs`) also say when a voice lacks pages (docs/use-cases.md, *Page types* → *Song books*). Where `computeVoiceValidationSummary` judges the other signals (a set with a list of expected voices, as every analysed set has), it asks `missingSongs` (`voice-completeness.ts`, pure) about every voice row with pages. A voice it names is structurally short the way a voice with a page-number gap is: `isVoiceStructurallyShort` is true whatever the staff count and the final barline say. So the row is in `shortNames` and in `voice_summary.short`, under the chip **Kan mangle sider**, in the status `missing_voices` and in the archive entry's `Komplett` flag, with no new field. The row carries the numbers (`InstrumentRow.missingSongs`), and the voice table prints them in the place of "kan mangle sider": "1 side, kan mangle sang 1 til 16" (`songRangeText`: a run as "1 til 3", a single number as it is, joined by commas).
>
> The rule, on the pages in use:
>
> 1. **A song book** is a set with a voice that passes the three-page test of the order rule. In any other set the rule says nothing.
> 2. **The voices that count** are the voice rows that read a song number on some page. A voice is judged only when every one of its pages reads one: a page with no number read may hold the songs.
> 3. **A song is missing from a voice** when the voice reads its number on no page and at least half of the other voices that count do (rounded up, at least one). So a number only one voice reads makes no other voice short, and a heading no voice reads is missed by none.
> 4. **The voice is flagged** when two or more missing songs are in a row, or when one missing song is the lowest number on a page in at least half of the other voices (the lost page held one song). One missing number alone is a heading OCR did not read.
>
> The score row is left out on both sides. It is never short (*Score pages and instrument lists*), and it is not one of the voices that count: only the first score page of each song prints the heading. A part that leaves out a song it rests in is flagged, since the text cannot tell that from a lost page; the words stay "kan mangle".
>
> Measured on 2026-12-15 on all 125 done sets: two sets are song books, the rule judges 11 voices and flags 2, both true (a voice with 1 page where the others have 11, "kan mangle sang 1 til 16", and a voice whose first page was never scanned, "kan mangle sang 1 til 3"). The one-song case of rule 4 matched no stored voice and is tested on made-up pages only.

## docs/spec.md

### Changed (step 2): Files, the line for `docs/spec/note-set-status.md`

The list of sections gets *Missing songs in a song book* after *Page order
within a voice*.
