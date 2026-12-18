# Delta: Archive files in the order the app shows

The text to add, change or remove in the two source-of-truth documents, and in
one older document the code points to.

## docs/use-cases.md

### Added: a paragraph in *Workflow* → *5. Synchronize to the archive*, after its first paragraph

> **A voice's file reads in the order the set's page shows.** Each voice goes up as one file with its pages in the order of the voice table (see the spec, *Page order within a voice*), not in the order they came out of the scanner: a stack fed with the back sides first reads right on the set's page, and so it reads right in the archive. What a member reviewed is what the musicians open (decided 2026-12-15; until then the file followed scan order). The score's pages are in scan order, as its row on the set's page shows them.

### Changed: *Workflow* → *5. Synchronize to the archive*, the paragraph that starts "Synchronization is only available once"

Was:

> Re-syncing a set that was already pushed sends only the difference: the archive entry is kept, voices that were not uploaded before are added, and a voice whose pages changed since (a better scan preferred over the old one, a page rotated or cropped, a page added, removed or moved) is uploaded again and replaces its old file.

Becomes:

> Re-syncing a set that was already pushed sends only the difference: the archive entry is kept, voices that were not uploaded before are added, and a voice whose pages changed since (a better scan preferred over the old one, a page rotated or cropped, a page added, removed or moved, or a page order that is no longer the one the set's page shows) is uploaded again and replaces its old file.

### Changed: *Page types* → *Scores*, the bullet "In the archive"

Was:

> - **In the archive** the score is one file, *Partitur*, under *Dirigent / Partitur*. It is uploaded whether or not the set has its parts.

Becomes:

> - **In the archive** the score is one file, *Partitur*, under *Dirigent / Partitur*, with its pages in scan order as on the set's page. It is uploaded whether or not the set has its parts.

### Changed: *Data model*, `externalParts` of a note set

Was:

> externalParts (nullable JSON: per uploaded part, its voice, the archive's file id and a fingerprint of its pages, so a re-sync sends only the difference)

Becomes:

> externalParts (nullable JSON: per uploaded part, its voice, the archive's file id and a fingerprint of its pages in the order they were sent, so a re-sync sends only the difference)

## docs/spec/external-sync.md

### Changed: *The sink abstraction*, the bullet "Styreportalen connector", the sentence on the record

Was:

> `note_sets.external_parts` records, per uploaded part (the score, or one voice; records from before 2026-11-20 can also hold the cover), the portal's file id and a fingerprint (sha256 over the sha256 of each cleaned page, in order).

Becomes:

> `note_sets.external_parts` records, per uploaded part (the score, or one voice; records from before 2026-11-20 can also hold the cover), the portal's file id and a fingerprint (sha256 over the sha256 of each cleaned page, in the order the pages are sent). **The order is the one the set's page shows:** `planNotefils` sorts each voice's pages with `sortPagesInPart` (see *Page order within a voice*), handing it all of the voice's pages in scan order, as the set's page does, and sorts the score's pages by scan order, which is how the *Partitur* row shows them. `selectIngestFileRows` loads each page's stored analysis (`clean_analysis`, which holds the `pageOrder` and `rehearsalMarks` the sort reads). A file is one portal voice, which is not always one row of the voice table: a voice whose clef was read on one page and not on another is two rows there and one file here, sorted as one voice (1 of 739 voices with two pages or more on 2026-12-15; on the other 738 the file's order was the table's). Until December 2026 every part went up in scan order, so a voice scanned back sides first read right on the set's page and had page 2 before page 1 in the archive. On 2026-12-15, 104 voice files in 14 of the 30 uploaded sets lay in another order than the set's page showed, 73 of them against their own printed page numbers. Because the fingerprint follows the order, a voice whose shown order changes (the set was analysed again, an order rule changed, or the voice went up in scan order before this) is `changed` at the next sync of its set and replaces its old file. No set is synced again because of it, and a set's status does not look at the order.

## docs/spec/note-set-status.md

### Added: a paragraph at the end of *Page order within a voice*

> **The archive gets this order too.** The upload to Styreportalen builds each voice's file with `sortPagesInPart` (*Synchronization to an external archive* → *The sink abstraction*). So a change to these rules, or new hints from a re-run, also changes the file a later upload sends for that voice. The score is not a voice: its row and its file are in scan order.

## docs/specs/third-party-ingest-styreportalen.md

An older document, not one of the two, but `notefil-plan.ts` points to it. Two
sentences change. Its sentence that score pages go up "in scan order" stays.
(The labels below are not "Was" and "Becomes" because `check-delta.py` reads
only the two documents; both old sentences were checked against the file by
hand on 2026-12-15.)

### Changed: *Cover and overview handling*, the bullet "Instrument"

Old text:

> - **Instrument** pages are grouped by `assignedInstrument` and uploaded as one PDF per voice (see "PDF-only constraint").

New text:

> - **Instrument** pages are grouped by `assignedInstrument` and uploaded as one PDF per voice, its pages in the order the set's page shows them (`sortPagesInPart`; `docs/spec.md`, *Page order within a voice*), not in scan order (see "PDF-only constraint").

### Changed: *Re-ingest policy*, "The record"

Old text:

> The fingerprint is sha256 over the sha256 of each cleaned page of the part, in display order, so a different page, an in-place rotate or crop, a page added or removed and a new order all change it.

New text:

> The fingerprint is sha256 over the sha256 of each cleaned page of the part, in the order the pages are sent (a voice in the order of the set's page, the score in scan order; until December 2026 both were in scan order), so a different page, an in-place rotate or crop, a page added or removed and a new order all change it.
