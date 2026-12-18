# Delta: The question before a re-sync says which voices are replaced, and why

The text to add, change or remove in the two source-of-truth documents. One
entry per section touched.

## docs/use-cases.md

### Changed: *Workflow* → *5. Synchronize to the archive*, the paragraph that starts "Synchronization is only available once"

Was:

> Before a re-sync the set's page lists what will be sent ("Nye: Horn 3", "Erstattes: Klarinett 2", "22 stemmer er uendret"); with nothing changed it says so, sends nothing, and the set counts as published again.

Becomes:

> Before a re-sync the set's page says what will be sent. It names each voice whose file in the archive is replaced, with what changed in it ("Dette erstattes i Styreportalen: Klarinett 2: samme sider i ny rekkefølge (side 1 og 2 har byttet plass). Trompet 1: side 2 er endret, side 4 er ny."), names the new voices ("Nye stemmer: Horn 3") and counts the rest ("22 stemmer er uendret og blir liggende"). Voices with the same reason share a line, so a set where many voices only changed order stays short. A page number is the page's place in the voice as the set's page shows it. What it can say depends on when the file went up: "same pages, new order" and "new file name" are known for every file; which page was edited, swapped for another scan, added or taken out is known for a file uploaded since December 2026, when the upload began to record each page. For an older file it says how many pages the file has now and had before, or "en eller flere sider er endret". With nothing changed it says so, sends nothing, and the set counts as published again.

### Changed: *Workflow* → *5. Synchronize to the archive*, the paragraph "Only approved pages, unless the director asks for all"

Was:

> The confirmation starts with what will not go up, voice by voice and with the reason ("Dette lastes ikke opp: Klarinett 2: hele stemmen, fordi ingen av sidene er godkjent. Klarinett 1: 1 av 3 sider, fordi den ikke er godkjent."), then only counts what goes up ("Resten lastes opp (22 filer)."): the director must decide on what stays behind, not read the list of what is fine (decided 2026-12-12, after the list of 23 voices that went up hid the two that did not).

Becomes:

> The confirmation starts with what will not go up, voice by voice and with the reason ("Dette lastes ikke opp: Klarinett 2: hele stemmen, fordi ingen av sidene er godkjent. Klarinett 1: 1 av 3 sider, fordi den ikke er godkjent."), then only counts what goes up ("Resten lastes opp (22 filer)."): the director must decide on what stays behind, not read the list of what is fine (decided 2026-12-12, after the list of 23 voices that went up hid the two that did not). A file that is replaced is not "what is fine": it swaps what the musicians already have, so on a re-sync those voices are named too, after what will not go up (decided 2026-12-15, see the paragraph above).

### Changed: *Data model*, `externalParts` of a note set

Was:

> externalParts (nullable JSON: per uploaded part, its voice, the archive's file id and a fingerprint of its pages in the order they were sent, so a re-sync sends only the difference)

Becomes:

> externalParts (nullable JSON: per uploaded part, its voice, the archive's file id and a fingerprint of its pages in the order they were sent, so a re-sync sends only the difference; since December 2026 also each sent page's id and hash, so a re-sync can say which page changed)

## docs/spec/external-sync.md

### Changed: *The sink abstraction*, the bullet "Styreportalen connector", the sentence on the record

Was:

> **Re-sync sends the difference:** `note_sets.external_parts` records, per uploaded part (the score, or one voice; records from before 2026-11-20 can also hold the cover), the portal's file id and a fingerprint (sha256 over the sha256 of each cleaned page, in the order the pages are sent).

Becomes:

> **Re-sync sends the difference:** `note_sets.external_parts` records, per uploaded part (the score, or one voice; records from before 2026-11-20 can also hold the cover), the portal's file id and a fingerprint (sha256 over the sha256 of each cleaned page, in the order the pages are sent). Since December 2026 a record also holds `sent`: per page in the order sent, the page's id (`files.id`) and its sha256. The fingerprint still decides whether a part is sent; `sent` only explains a change (*The check before a sync*).

### Changed: *The sink abstraction*, the bullet "The check before a sync", the sentences on `changes`

Was:

> It also finds `changes` (parts added, parts changed, count unchanged) from the record, and with nothing to send it does not open the portal. The director confirms which voices to create and, on a re-sync, sees what will be sent.

Becomes:

> It also finds `changes` (parts added, parts changed, count unchanged) from the record, and with nothing to send it does not open the portal. For each changed part it also says why (`changes.why`, from the pure `whyChanged` in `notefil-plan.ts`), so the question can name the voice and what is different in it. With `sent` on the record it compares page by page: a page whose id is in both lists with another hash was edited, an id only in the plan is new (or, where it holds the place of an id that is gone, another scan of that page), an id only in the record was taken out, and the pages in both lists in another order were moved. A record without `sent` (every upload before this) gives less: the plan's pages put in scan order and hashed give the recorded fingerprint when the pages are the same and only the order is new (every part went up in scan order until `archive-page-order`); a part with the same fingerprint and another file name was renamed; otherwise the reason is the page count now and before (`pages`), or only "changed". Page numbers in the reasons are places in the plan's order, which is the order the set's page shows. The reasons are stored with the check's result, and the confirm (`sync-confirm.tsx`) only prints them: one line per reason, the voices that share it named together. A stored check from before this has no `why` and shows the count. The director confirms which voices to create and, on a re-sync, sees what will be sent.

## docs/specs/third-party-ingest-styreportalen.md

An older document, kept in step by hand (`check-delta.py` does not read it).

### Changed: *Re-ingest policy*, "The record"

Old text:

> the notefil's portal id (`notefilId`, the file-list row's `data-id`), a fingerprint and the time.

New text:

> the notefil's portal id (`notefilId`, the file-list row's `data-id`), a fingerprint and the time. Since December 2026 also `sent`: each sent page's id and sha256, in order, which lets the check say what changed in a part (`whyChanged`).
