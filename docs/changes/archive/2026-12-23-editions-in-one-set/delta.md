# Delta: Two editions of one song in one note set

## docs/use-cases.md

### Added: *UC-6b*, a paragraph after "Notegruva notices the mixed set itself."

> **Two editions of one song.** Some songs are printed both for full band and with numbered parts ("Part 1 in Bb") for a band of any size. Scanned together they land in one note set, since the title is the same. When the analysis finds a full set of numbered sheets beside a full set of ordinary ones, Notegruva moves the numbered sheets to a note set of their own by itself, named like the first with "(flex)" after the title. Both sets show a line that says so, with a link to the other set and **Slå sammen igjen**, which puts the pages back; the set is then never split this way again. If someone has worked on the set, nothing moves by itself: a page is approved, marked for a new scan or ignored, a voice or page type is set by hand, pages were moved in or a set was merged in by hand, or the set is uploaded. The banner with **Del opp**, **Se sidene** and **Avvis** shows instead, and says how many pages each edition has. **Del opp** then keeps the ordinary part names in this set, also when they are the fewest. Sheets that print the header of neither edition may be a third one. They are only suggested, in the same banner. Two editions that both have ordinary part names are not found; the director splits them with the tick boxes.

### Changed: *Flex sets*

Was:

> The beginners' sheet ("Super Part") and "Soloist 1" and "Soloist 2" are parts of their own too.

Becomes:

> The beginners' sheet ("Super Part") and "Soloist 1" and "Soloist 2" are parts of their own too. A sheet that prints "Aspirant Solo 2 in Eb" is Soloist 2 in Eb.

## docs/spec/batch-ingestion.md

### Added: a section after *Detecting a mixed set*

> #### Two editions of one song
>
> The same title on both sides vetoes every cut above, so two editions of one song never read as two pieces. `detectEditions` (core, pure) looks for one case only: a flex edition beside an ordinary one. It runs in the analysis before `detectPieceSplit`, on the first page of each part, copies left out.
>
> - **The sign.** The pages that print a flex part (*Flex sets* in `processing-pipeline.md`) and the pages that name an instrument and no part each hold at least 5 voices, and at least 4 of the voices are in both groups. An ordinary flex set has only a few sheets with no number (percussion), so it does not match. On 2026-12-23 the rule matched 1 of the 157 stored sets, 87 of them with 10 pages or more: *New kids on the block!*, which does hold several editions (`edition-census.mts` in the `diagnose` skill).
> - **Sheets with no number.** Each group's usual header lines are the lines in the top 16 % that at least half of its first pages print, without part labels and tempo marks. They are compared as printed, capitals and punctuation included, since that is often all that differs ("Fanfare & Funk!" and "Fanfare & Funk"). A sheet with no number goes with the group it shares most lines with, and on a tie it stays. A page with no such line goes where the page scanned before it goes when the two are on the same voice, and copies follow their page.
> - **What moves.** The flex edition moves to a new set through `splitPages`, once the result is stored (`splitOffFlexEdition` in `lib/edition-split.ts`, called by the ready-check). The new set gets the title with " (flex)" after it, which a new analysis keeps, the credits, what a person typed, and `edition_of_note_set_id`, which names the set it came from. Both sets are analyzed again. The new set is added to the `outcome` of the batch the pages came with, so the batch's email waits for it and names it.
> - **When it only suggests.** The pieces are always written to `split_suggestion`, each with an `edition`. They stay there, and the banner shows, when someone has worked on the set: a page with a verdict, a picked version, or a voice, page type or ignore set by hand; voices renamed or merged; an upload, done or tried; or pages put into the set by hand (`manual_actions`; "Sorter på nytt" does not count). The same goes when the org has no room for another set. **Del opp** gives the new sets the same title, credits and link as the split by itself, and the ordinary edition keeps the set whatever its size.
> - **A third edition.** The part pages that share no line with either group are a piece of their own in `split_suggestion` if at least 4 of their voices are also in the ordinary edition. The score and the sheets with no part name that print none of the lines go with them. They never move by themselves. When an edition has been split from the set, the sign is gone, so its later analyses ask only for the third edition.
> - **Undo.** **Slå sammen igjen** merges the new set into the first with `mergeNoteSetInto`. A merge of two editions, by this button or by "Slå sammen", stamps `split_suggestion_dismissed_at` on the set that stays, and nothing is split or suggested there again. Voice dedupe still keeps the editions apart, so no sheet of one is hidden as a copy of the other. When a set with editions split from it is merged into another set, those editions link to that one.
>
> Header lines alone matched 15 of the 87 sets, 14 of them wrongly, and music that fits together on sheets with no usual header line matched 24 of 67. So neither starts a split.

### Added: *After analysis*, a bullet after "Any other match"

> - **Two editions of one song** (one set's `edition_of_note_set_id` names the other, or both name the same one): never merged by the check and never a candidate for each other. A later page of the song that prints a flex part goes with the flex edition, and one that names an instrument and no part with the other, instead of `ambiguous` (`setsOfEdition` in core). A group of new pages that holds both is cut in two first (`separateEditions`).

## docs/spec/processing-pipeline.md

### Changed: *Flex sets*, **Data shape.**

Was:

> `"1"` to `"9"`, `"super"`, or `"solo 1"` and `"solo 2"`.

Becomes:

> `"1"` to `"9"`, `"super"`, or `"solo 1"` to `"solo 9"`.

### Changed: *Flex sets*, **Reading it.**

Was:

> "Part 3 in F", "Part 1, Bb", "3 in C", "PART 3", "Super Part in Eb", "Soloist 2".

Becomes:

> "Part 3 in F", "Part 1, Bb", "3 in C", "PART 3", "Super Part in Eb", "Soloist 2", "Aspirant Solo 2 in Eb" (`"solo 2"`). A solo sheet that names no instrument is a voice named by its label, "Soloist 2 in Eb", the way "Part 6 in Eb" is. "Aspirant Solo slagverk" has no number: it is a percussion sheet with no part.

## docs/spec/storage-and-database.md

### Added: the `note_sets` columns

> Splitting two editions of one song adds **`note_sets.edition_of_note_set_id`** (nullable, `ON DELETE SET NULL`): the set this edition was split from (*Two editions of one song* in `batch-ingestion.md`).
