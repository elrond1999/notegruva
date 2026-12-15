# Archive files in the order the app shows

Status: done
Date: 2026-12-15

## Why

Scan order is not reliable (a stack fed with the back sides first puts page 2
before page 1), so the set's page orders a voice's pages by rules that read the
page itself. The upload to Styreportalen does not use those rules: it builds
each voice's file in scan order. A member checks a voice that reads right in
Notegruva, and the file the musicians open in the archive has its pages in
another order.

One case: in "12 Easy Christmas Songs" (not uploaded yet) the flute voice is
shown as songs 4 to 6, 7 to 9, 10 to 12. Its pages were scanned 7 to 9, 10 to
12, 4 to 6, and that is the order the archive file would get.

Measured on production on 2026-12-15 (read-only, with the app's own
`planNotefils` and `sortPagesInPart`):

- 30 sets are in the archive. 345 of their voices have two pages or more.
  **112 voice files in 15 sets lie in the archive in another order than the
  app shows.** 51 of them are two pages swapped.
- In 45 of the 112, pages that print a page number are out of order in the
  file. In 28 more, a page numbered 2 or higher lies before the page with no
  number (a first page rarely prints one). The last 39 differ only by the
  weaker signs (the first-page sign, bar numbers, rehearsal letters).
- **8 of those 39 are the other way round.** "18 Christmas Songs" is a song
  book that was scanned in the right order, so its archive files are right
  today. The app shows 8 of its 9 voices in a wrong order (sorted by tempo
  marks) until `song-book-page-order` ships and the set is analysed again.
  That leaves 104 voice files in 14 sets that this change puts right.
- Where two pages of an uploaded voice both print a page number (174 pairs),
  scan order has them right in 113 (65 %).
- Most hit: "The hunchback of notre dame" (30 voices), "Snow white fantasy"
  (14), "The Great Locomotive Chase" and "Cirque Du Soleil" (12 each).
- In the 107 sets not uploaded yet, 142 voices would go up in another order
  than shown.

## What changes

- **A voice's file gets the order of the set's page.** The upload sorts each
  voice's pages the way the voice table does, so what a member reviewed is what
  the archive gets. The check before an upload and the upload itself plan with
  the same code, so the question the director confirms still matches.
- **The score stays in scan order.** The set's page shows the *Partitur* row in
  scan order, so "the same order as the app shows" changes nothing for it.
- **A new order counts as a change.** The archive record of a voice is a
  fingerprint of its pages in order. With the new order, a voice whose shown
  order differs from scan order no longer matches its record. Nothing happens
  to a set until someone uploads it again. Then those voices are replaced (the
  new file goes up first, then the old file is deleted), and the question
  before the upload counts them ("12 erstattes med ny versjon").
- The same holds later: when a voice's shown order changes (the set was
  analysed again, or an order rule got better), the next upload of that set
  replaces that voice's file.

In the code: `planNotefils` (`notefil-plan.ts`) calls `sortPagesInPart` for
each voice instead of `bySortOrder`, and `selectIngestFileRows`
(`ingest-files.ts`) also loads what the sort reads
(`clean_analysis.pageOrder` and `rehearsalMarks`). `voice-plan.ts` sorts by
scan order too, but only to list the set's voices, not pages in a file: it
stays.

## Out of scope

- The order rules themselves (`apps/web/src/lib/page-order.ts`). The proposal
  `song-book-page-order` changes them; this change only calls them.
- The order of the score's pages, in the app and in the archive.
- Putting pages in order by hand (not offered, see `use-cases.md`, UC-6).
- Uploading sets again by itself after the deploy (see *Decisions*).

## Decisions

- 2026-12-15, owner: "The upload should use the same order as the app shows."
- 2026-12-15, owner: "Yes, option A". The 104 voice files already in the
  archive get no special case. A set stays *Publisert* and its files stay as
  they are until someone presses **Last opp på nytt til Styreportalen** on it
  or uploads it for another reason; that upload replaces the voices whose
  order differs, and the question before it says how many. A replaced file is
  a new file in the archive: the old one is deleted, so a link someone saved
  to it would stop working. Not chosen: keeping a voice's file until its pages
  change (the 104 files would stay in the old order for good), and uploading
  the 14 sets again on purpose after the deploy.
- 2026-12-15: the score keeps scan order, because that is what the app shows
  for it. Sorting the score is a change of its own (a score page prints no
  part label, and nothing has measured the rules on score pages).
- 2026-12-15: the upload calls only `sortPagesInPart`, once per file, with all
  of that file's pages in scan order (the order the set's page hands them
  over in). `song-book-page-order` removes `comparePagesInPart` and makes the
  sort look at the whole voice, so a pair-by-pair compare would drift from the
  app. A row of the voice table that holds two voices of one list line
  ("1st & 2nd Horns") is two files, each sorted by itself. The other way
  round, a file can hold pages of two rows: the table splits a voice by clef
  when the clef was read on one page and not on another, and the upload keeps
  them as one file (unchanged, and tested since before this change). Such a
  file is sorted as one voice. Checked on production: the file's order is the
  voice table's order on 738 of 739 voices with two pages or more, and the one
  left is such a two-row voice ("Home for Christmas", tenor sax).
- 2026-12-15, accepted risk: where the rules get a voice wrong, the file is
  now wrong too, and nobody can reorder by hand. Today such a voice goes up in
  scan order, which may be right. On the 174 pairs above, the rules below the
  page number (taken alone, on the stored hints) are right in 152 (87 %),
  scan order in 113 (65 %); with the page number the rules have all 174 right.
  A wrong order shows on the set's page, where the member reviews it, and a
  better rule reaches the archive with the next upload.
- 2026-12-15: **this ships after `song-book-page-order`** (approved the same
  day, not built yet), and after "18 Christmas Songs" has been analysed again.
  Shipped before that, an upload of that set would replace 8 right files with
  files sorted by tempo. The guard is a task before the merge:
  `.claude/skills/diagnose/archive-order.mts --titles` must no longer list
  that set. No code guard: after the song book change the set's shown order
  is its scan order, so nothing is left to guard.
- 2026-12-15: `docs/specs/third-party-ingest-styreportalen.md` gets a matching
  edit in the same PR (two sentences, in the delta). The code points to it
  (`notefil-plan.ts`). Its sentence that the score goes up "in scan order"
  stays true.

## Open questions

None. The one question (what to do with the voice files already in the
archive) is settled under *Decisions*.
