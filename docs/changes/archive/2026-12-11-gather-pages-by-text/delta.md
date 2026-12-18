# Delta: Tap a text on a page to gather the song's pages, behind a flag

## docs/use-cases.md

### Added: UC-6c: Gather a song's pages from a line of text (under "Use cases", after UC-6b)

A song's pages are spread out: some in its note set, some unsorted, some in a set where they do not belong. The director sees the song's name on a page and wants the rest of them. This works in an organization where the team has enabled it (the WorkOS feature flag `gather`).

With a page open in the large view, the director taps or clicks a line of text on it. The line is marked, and a panel shows the text as Notegruva read it. The text can be corrected or shortened, and more lines can be tapped; a page must then have all of them. Tapping a marked line again removes it. Double tap still zooms.

On a note set's page the panel says how many pages outside the set have the text, and where they are: "14 sider utenfor dette notesettet: 9 usorterte, 5 i «Polar Express»". It also says how many of the set's own pages have it. **Hent sidene** brings the pages into this note set. The unsorted ones are included from the start. Pages in another note set may belong there, since a medley prints the names of its songs, so each such set is listed with its page count and nothing is taken from it until the director ticks it. The set's name is a link that opens it in a new tab, and a ticked set shows the pages that would leave it. The unsorted pages are only counted. A set that is approved, published, being uploaded or being processed is listed with the reason its pages cannot be taken, and so is a set where every page has the text: that is **Slå sammen**. A page someone moved out of this set, or answered **Ikke her** for, is not counted.

In the staging area the tap gathers unsorted pages only. **Nytt notesett** makes a set of them and the page itself. When note sets that exist have pages with the text, the panel names them and offers **Legg i «…»** instead.

**Where the text stands counts too.** A title fits a page that prints it at the top, or small at the top or bottom as later pages of a part do. A page with the same words in the middle of the music (a medley that names its songs) does not fit. A catalog number or an order number fits wherever it is printed, also when it runs up the side of the page. Text along the left and right edge can be tapped like any other. Of a store's order line only the order number is shown, since the line also names the buyer.

**Text that is found everywhere gets no button.** "Trumpet 1" or "Allegro" would gather half the library. An instrument, a tempo, a credit or a text found in more than three other songs is not enough by itself. The panel says why ("Finnes i 43 andre notesett") and asks for one more line.

**A large move asks twice.** When more than 20 pages would move, or pages would leave more than one other note set, the button opens a question first. It says how many pages move and from where ("Flytt 34 sider? 22 usorterte, 8 fra «Polar Express», 4 fra «Mambo»"), shows the pages that leave each note set with a link to the set, and its button repeats the number: **Flytt 34 sider**. This holds in the staging area too.

Afterwards the sets are analyzed again, as for any move, and the page says how many pages came and from where, with **Angre**. That puts pages from other sets back where they were and unsorted pages back in the staging area. It is on the page of the set that got the pages, also for pages gathered in the staging area, and can be pressed once the set is analyzed. It is offered until the set is approved or uploaded, or one of the pages has moved on. After **Angre** the same pages can be gathered again with a better line.

A page with no readable text is never found this way.

## docs/spec/batch-ingestion.md

### Added: Gathering pages by a line of text (under "Batch ingestion", after "Detecting a mixed set", before "\"Ny\": what nobody has looked at")

For an org with the `gather` flag (*Organizations* → *Organization feature flags*), a tap on a line of text in the lightbox finds every page of the org with that text (docs/use-cases.md, *UC-6c*). Without the flag the lightbox gets no lines and every action here refuses.

- **The match** is pure (`packages/core/src/pipeline/text-gather.ts`). A picked text is normalized as titles are (*`groupPages`* → *Titles*) and fits a page when one of the page's stored lines (`rawLines`) or margin lines holds it as whole words, in the right zone. A catalog or order number counts in any zone. Any other text counts in the top 20% of the page, below `FOOTER_BAND`, and in the margin lines. The exact place is not asked for: page 2 of a part prints the title at another place than page 1. A text picked from the middle of a page is looked for in the same zones. With several picked texts a page must have them all. Only the same letters and digits count: there is no allowance for misread text. A running page number at either end of a tapped line is left out (`gatherTextOf`): "Mambo - 2" is searched for as "Mambo", or it would find page 2 of each part and nothing else.
- **Which pages.** Pages in use in the org: not ignored, and not a duplicate (it follows its primary). Pages of a batch that is still arriving are left out too. And for the set on screen: a page a person moved out of it (`moved_from_note_set_id`, or one of the moves in `manual_actions`) or answered "Ikke her" for (`staging_suggestion_dismissals`). Pages that left it by **Angre** are not.
- **Which sets give pages.** All but those that are approved, published, being uploaded or in analysis, and those where every page fits. These are named in the answer with the reason. In the staging area the sets are targets instead, and only one being uploaded or in analysis is closed.
- **When a text is too general.** At least one picked text must say something about the song: a usable title (`usableTitle`, which refuses instruments, tempo words, playing instructions and credits), a catalog number or an order number. And the match may reach at most `GATHER_MAX_SONGS` (3) other songs. A song is another note set with a fitting page or, among unsorted pages, a title that at least two of them read (`titlesMatch`). Sets are counted whether or not their pages can be taken. Pages are never the measure: one song can have 300.
- **When a move asks twice.** `needsGatherConfirmation` (pure, beside the match) says yes above `GATHER_CONFIRM_PAGES` (20) pages, or when more than `GATHER_CONFIRM_SETS` (1) other sets lose pages. It counts what the person chose to move, with the unsorted pages. The server decides: `gatherPages` moves nothing and answers that it needs a confirmation, the panel asks, and the yes sends the same request marked as confirmed. The question shows every page that leaves a set (`GatherSet.pages`, in the set's order, sent only for sets that can give pages), and so does the panel for a ticked set, since a small move is never asked about. Unsorted pages are sent as a count only. In the question **Avbryt** has the focus, so Enter pressed twice moves nothing. **Angre** never asks.
- **Speed.** When a page has been open for a quarter of a second, one query loads the header, footer and margin lines and the catalog numbers of every page in use, and every line of the open page is counted against them in memory (`lib/text-gather.ts`), so a tap is answered from what is already loaded. It is read with `GET /api/files/<id>/lines`, not a server action: those run one at a time and would hold up a verdict. A second line or a corrected text asks the server again. Measured on 2026-12-11 over 2,800 pages in use, database time only: 0.35 to 0.36 s, and 0.9 MB of text, the same for one line and for all of them. The time grows with the number of pages. If it gets slow, the step to take is a table with one row per line.
- **The move.** `gatherPages` works the match out again on the server and compares it with what the panel counted: each source's pages have a key, a hash of their ids, that goes to the browser and back. If one differs, nothing moves and the new answer is returned. Otherwise every source is checked, then the unsorted pages move through `placeStagingPages` and the rest as in `movePages` (`movePagesFromSets`). Each source and the target are analyzed again once.
- **Undo.** A gather is one row in `page_gathers`: the target, the picked texts and, per page, the set it came from. `undoGather` moves exactly those pages back to their sets (`returnPages`), and the unsorted ones, with those whose set is gone, to a holder in the staging area as **Flytt til usorterte** does, so the set they leave is never suggested for them. A target left empty is deleted. It refuses when the target is approved, being uploaded or being processed, or when one of the pages is no longer in it.
- **The log.** `pages.gather` and `pages.gather.undo` in `manual_actions`, one row per source. A gather is logged on the set the pages left; for unsorted pages, on the set they went to.

The lightbox (`app/_components/`) draws the marks over the page image, inside the part that zooms. A tap picks the nearest line when it lands on one or within half a line's height of it (14 pixels for a finger), and counts as a tap only when no second tap follows, since a double tap zooms. The page that holds the lightbox says what a tap does through `TextGatherContext`; without it no line can be tapped. Nor can a page whose image was turned or cut since it was read, and on a set's page nothing can be tapped while the set is in analysis. While a line is picked the panel stands where the voice list does, with the same rules for keys: Escape and back close it first, and no verdict key works.

The browser never gets the margin lines as read: a store's order line names its buyer. An edge with an order number gives one line, "Ordrenummer" and the number (`lib/text-gather-boxes.ts`).

## docs/spec/processing-pipeline.md

### Changed: Stage details (the item "Line geometry")

Was:

> every OCR line carries `height` and `centerY`, and — on Paddle-sourced lines — `centerX`; the output also carries `pageWidth` alongside `pageHeight`.

Becomes:

> every OCR line carries `height` and `centerY`, and, on Paddle-sourced lines, `centerX`, `left` and `right`; the output also carries `pageWidth` alongside `pageHeight`. Those two are the furthest edge of any text, not the size of the image, which is `imageWidth` and `imageHeight`. A line read before `left` and `right` were stored gets an estimated width from its text and height when it is marked on the page (*Batch ingestion* → *Gathering pages by a line of text*), and the image's size is read from the image.

### Added: Stage details, the item "Margin text", last sentence

A margin line also stores `centerY` and `height` along the edge it was read from, so it can be marked on the page. An empty `marginLines` says the margins were read and hold no text. `pnpm ops read-margins` reads them for pages processed before they were stored (2026-12-11), from the cleaned page and nothing else of it.

## docs/spec/organizations.md

### Added: last paragraph of "Organization feature flags"

`gather` enables gathering pages by a line of text (*Batch ingestion* → *Gathering pages by a line of text*). It has no `scope` and no setting for directors: nothing happens until a person presses a button. A flag that is removed hides it within a minute, and pages already gathered stay where they are.

## docs/spec/storage-and-database.md

### Added: "Schema", after the tables for matching by music

Gathering pages by a line of text adds **`page_gathers`** (`id`, `org_id`, `note_set_id` with `ON DELETE CASCADE`, `texts`, `pages` as a list of `{ fileId, fromNoteSetId }` where null means unsorted, `created_at`, `undone_at`): what **Angre** needs to put the pages back. It does not say who did it. Its rows are deleted with the org's other data.

## docs/spec.md

### Changed: the sections of `docs/spec/batch-ingestion.md`

Was:

> *Moving some pages between sets ("Flytt til…")*, *"Ny": what nobody has looked at*

Becomes:

> *Moving some pages between sets ("Flytt til…")*, *Gathering pages by a line of text*, *"Ny": what nobody has looked at*
