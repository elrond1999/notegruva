# Delta: Music sorts more pages by itself, and suggests less

## docs/use-cases.md

### Changed: *UC-2* staging area, the paragraph "Notegruva also says where waiting pages may belong"

Was:

> In an organization where the team has enabled music reading (WorkOS metadata `music: enabled`), such a page is also compared by its music with the note sets its own upload made or added to, right after the upload is sorted. When the bars on it line up clearly with the bars on pages of one set, the page is put in that set: that is part of sorting, not a suggestion. When the match is less clear, the page is suggested for that set, or for the two sets it fits, with the reason "samme musikk". A set that is approved or being published never gets a page by itself; there a clear match is a suggestion too. This works for wind parts. Percussion parts, scores and covers are rarely matched.

Becomes:

> In an organization where the team has enabled music reading (WorkOS metadata `music: enabled`), such a page is also compared by its music with the band's note sets, right after the upload is sorted: the sets its own upload made or added to, and the sets of earlier uploads. When the bars on it line up clearly with the bars on pages of one set, the page is put in that set: that is part of sorting, not a suggestion. The same check runs on the pages of the upload that went into a song only because they were scanned next to it: when their music clearly belongs to another set, they move there. When the match is less clear, the page is suggested for that set, or for the two sets it fits, with the reason "samme musikk"; a weak match says nothing. Music never chooses on its own between two sets that share music (two carol books with the same carol): there a clear match is a suggestion. A set that is approved or being published never gets or loses a page by itself; there a clear match is a suggestion too, and a page a person placed stays where they put it. This works for wind parts. Percussion parts, scores and covers are rarely matched.

## docs/spec/batch-ingestion.md

### Changed: *Matching by music*, the bullet **When.**

Was:

> - **When.** Right after a batch is grouped (`lib/music-pass.ts`), for each page the batch left unsorted. Not for pages of earlier batches, and never for a page a person put in the staging area (those sit in a holder of their own, a `moved` batch, which the pass skips). The candidates are the note sets that received pages of this batch, and no others: staff width only holds inside one scan session, and music across sessions only works for first pages.

Becomes:

> - **When.** Right after a batch is grouped (`lib/music-pass.ts`), for two kinds of page of this batch: each page the batch left unsorted, and each page that is in its set by scan order alone (not one of the set's named pages, see below). Not for pages of earlier batches, and never for a page a person put in the staging area (those sit in a holder of their own, a `moved` batch, which the pass skips) or a page a person placed. The candidates are the note sets of the org, with two kinds: **batch sets**, the sets that received pages of this batch, and **other sets**, every other set of the org that has named pages. Most misplaced pages belong to a set of another scan session: in the replay of 2026-12-11, music with batch sets only found 2 of 22 pages that sat in the wrong set.

### Changed: *Matching by music*, the bullet **Staff width first.**

Was:

> - **Staff width first.** A set is a candidate for a page only when one of its **named pages** from this batch (a page whose own title or running title says the set's title, or that prints the same catalog or order number as such a page) has a staff width within 1% of the page's (`staffWidth`, see *Extract*). A page with no staff width is not matched. This costs nothing and removes most sets.

Becomes:

> - **Staff width first, inside the batch.** A batch set is a candidate for a page only when one of its **named pages** from this batch (a page whose own title or running title says the set's title, or that prints the same catalog or order number as such a page) has a staff width within 1% of the page's (`staffWidth`, see *Extract*). This costs nothing and removes most batch sets. Staff width changes between scan sessions, so other sets are candidates without it, and so is every set for a page with no staff width.

### Changed: *Matching by music*, the bullet **Reading.**

Was:

> - **Reading.** The pass queues the page, and up to three named pages of each candidate set (the same printed page number first, then the nearest staff width), as rows in `omr_jobs`, and starts the OMR machine.

Becomes:

> - **Reading.** The pass queues the page, and up to three named pages of each candidate batch set (the same printed page number first, then the nearest staff width), as rows in `omr_jobs`, and starts the OMR machine. For other sets, pages read by earlier passes are used; a set with fewer than three read named pages gets up to three queued (the same printed page number first), so a batch adds few of them. A set whose arranger the page contradicts (`arrangersConflict`, as grouping has it) is no candidate: another arrangement of the same tune has the same music.

(The rest of the bullet stays.)

### Changed: *Matching by music*, the bullets **Scoring.**, **A clear match places the page** and **An unclear match is a suggestion**

Was:

> The best set and the next one are stored in `music_matches` when the best scores at least 8.

> - **A clear match places the page** (`MUSIC_PLACE`: a score of at least 30, and at least 10 above the next set's). The page goes into the set through `placeStagingPages`, as when a person takes a suggestion, and `music_matches.placed_at` is stamped. This follows the rule for placing a page (*Unsorted pages*): very likely to belong. Two things make it a suggestion instead: the set is approved (its approval covers every page it has), or the Styreportalen sync holds it. What a person approved or is publishing does not change by itself. A page's verdict is made once (`music_matches` has one row per page): a second run changes nothing.

> - **An unclear match is a suggestion** (`MUSIC_SUGGEST`: a score of at least 8).

Becomes:

> The best set and the next one are stored in `music_matches` when the best scores at least 15 (a batch set) or 20 (another set). Against another set the page is scored with up to six of its read named pages (the same printed page first, then the nearest number of bars played): in the replay six gave the same verdicts as all of them, three lost some. To spare the web machine, a page is first scored against the batch sets, and against other sets only when they do not settle it: an unsorted page with no clear match, or a page in a set by scan order whose own set scores under 25 (in the replay every page that belonged elsewhere scored under 19 against its own set).

> - **A clear match places the page** (`MUSIC_PLACE`: a score of at least 25, and at least 15 above the next set's; for a page that is in a set by scan order, 15 above its own set's). An unsorted page goes into the set through `placeStagingPages`, as when a person takes a suggestion; a page in a set by scan order is moved to the other set as **Flytt til notesett…** does. `music_matches.placed_at` is stamped. This follows the rule for placing a page (*Unsorted pages*): very likely to belong. Three things make it a suggestion instead: the set is approved (its approval covers every page it has), the Styreportalen sync holds it, or the set **shares music** with another batch set (a named page of each scores at least 25 against the other: two carol books with the same carol, a medley and the song it quotes). For a page in a set by scan order the first two count for the set it is in as well, and while that set is still being analyzed the move waits: the sweep tries again, for up to two hours after grouping. What a person approved or is publishing does not change by itself. A page's verdict is made once (`music_matches` has one row per page): a second run changes nothing.

> - **An unclear match is a suggestion** (`MUSIC_SUGGEST`: a score of at least 15 for a batch set, 20 for another set). Only for an unsorted page: a page in a set by scan order that does not clearly match another set stays where it is, with no suggestion.

### Changed: *Matching by music*, the bullet **What it is not.**

Was:

> - **What it is not.** It never matches a page with a set from another batch. It cannot tell that a page's song has no set at all, so the bar for placing is high: two pieces that share music on purpose (a medley and the song it quotes) score far above it, and only the distance to the next set and the staff width tell them apart. Unpitched percussion, scores and covers read badly and rarely match.

Becomes:

> - **What it is not.** It cannot tell that a page's song has no set at all, so the bar for placing is high, and a weak match is not even a suggestion: in the replay, a page whose song had no set reached at most 20 against a batch set, and a page of a carol book reached 22 to 35 against another book with the same carols, which the rule on shared music catches. It is not part of `groupPages`: reading takes minutes on another machine, so music corrects grouping right after it, not during it. Unpitched percussion, scores and covers read badly and rarely match, and a reading of under 12 bars never reached the bar for placing.

### Changed: *Matching by music*, the paragraph after the bullets

Was:

> Simulated on the study's six batches with running titles in place (levels picked on the same data): music read for about a quarter of the pages. Of the 70 hard pages that got a score, 12 were clear matches, all to the right set; 21 were suggested for one set, all right; 23 were close calls where the best set was right for 12; 14 scored under 8. The highest score a wrong set got was 15.

Becomes:

> The levels were set on 2026-12-11 by a replay over the whole pilot library (`music-matrix.mts`, every page read, levels picked on the same data). Of the 203 pages with a staff width that sit in their set by scan order, each treated as unsorted: with batch sets, 22 are placed and none wrongly (the old level of 30 and 10 placed 19), also when the page's own set is taken away. Suggestions from 15: 25 right and 3 wrong, where from 8 they were 55 right and 42 wrong. Across sets of earlier batches, on the library as it stood before a person checked and moved 176 pages that day: 17 of the unsorted pages are placed, all as the person did, and 15 pages that sat in a set by scan order are moved, all 15 to the set they belong to, none wrongly. A rehearsal of the built pass on a local copy of that library (every batch, `rehearse-reanalyze.mts`) placed or moved 32 pages: 19 as the person did, 13 between two sets the person merged that day (warm-up books whose pieces were split off), none wrongly; the slowest batch took 14 seconds. One page credited to another arranger of the same carol was placed in the first build, which the arranger rule now stops. Only 869 of the 2,487 sorted pages had a staff width then.

## docs/spec/organizations.md

### Changed: *Music reading is opt-in per organization*, **What the flag gates.**

Was:

> **What the flag gates.** The music pass after a batch is grouped, the pages it places and the suggestions it makes (*Batch ingestion* → *Matching by music*).

Becomes:

> **What the flag gates.** The music pass after a batch is grouped, the pages it places or moves and the suggestions it makes (*Batch ingestion* → *Matching by music*).
