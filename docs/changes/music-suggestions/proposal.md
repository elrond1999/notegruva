# Matching pages by their music, behind a flag

Status: approved <!-- proposed | approved | building | done -->
Date: 2026-12-10

## Why

Some pages print nothing about their song: no title, no catalog number, no running title. Today only scan order or a person places them. A study on six batches (2026-12-10, `docs/ideas/grouping-by-music.md`) showed that the music on the page can name the song. It costs machine time and needs a new engine, so the owner wants to try it in his own organization first, see what it does and what it costs, and then judge.

## What changes

- A new organization flag, `music`. Without it nothing below happens, except that every page gets its staff width stored.
- **Staff width.** When a page is processed, we measure how long its staves are, as a share of the page. Our own code, 0.14 s a page. Pages of one print have the same staff width.
- **After a batch is grouped**, each page it left unsorted is compared with the note sets the batch's pages went to. Only sets with the same staff width (within 1%) are candidates.
- **The music is read only where needed**: on the unsorted page and on up to three pages of each candidate set. The reader is homr, open source, on our own machine. The bars of the two pages are lined up and scored.
- **A clear match moves the page** into the set, as sorting does for a page that reads the set's title. Clear means a high score and far ahead of every other set.
- **An unclear match is a suggestion**, shown where suggestions are shown today, with the reason "samme musikk". When two sets are close, both are named and a person picks.
- A set that is approved or held by the sync never gets a page by itself. There a clear match is a suggestion too.
- Reading runs in a small service of its own (Fly app `notegruva-omr`) that starts when there is work and stops after. Its time is one line in the cost report and in *Kostnad*: reading music.
- Two operator commands. One runs the pass on a batch that is already grouped, to try it on pages that wait today. One reports pages read, pages moved, moved pages a person took out again, suggestions made, taken and refused, and the cost.

What to expect, simulated on the study's batches with the running-title rule in place (levels picked on the same data): music read on about a quarter of the pages. Of the 70 hard pages that got a score, 12 were clear matches and all 12 were right; 21 were suggested for one set and all were right; 23 were close calls where the best set was right for 12; 14 scored too low to say anything. Cost: an estimate of 3 kr on a day of 1,400 pages, where that day costs about 15 kr now. The cost line will say what it really is.

## Out of scope

- Checking pages that are already in a set (strays, mixed sets, false duplicates). Staff width looked good at it in the study (93% of planted strays flagged). The next change, if this one earns its keep.
- Sets from other batches. Staff width does not hold across scan sessions, and music across sessions only works for first pages.
- Unpitched percussion, scores and covers. They read badly and will rarely match.
- A setting for directors. While it is a test in the owner's organization the flag alone enables it. Before another organization gets it, it needs a setting that shows what it costs (the rule from 2026-12-09).

## Decisions

- 2026-12-10 (owner): A clear match is a move, not a suggestion. Suggestions are for unclear matches. The pass runs right after sorting, on the same upload, so it follows the rule sorting has: a page goes into a set when it is very likely to belong.
- 2026-12-10: The bar for a move is a score of 30 and 10 ahead of the next set. In the simulation the highest score a wrong set got was 15, so the bar is twice that. It rests on few pages (12 moves from one band), so every move is recorded, and a page a person takes out again counts as a wrong move in the report. Both levels are constants, to be tuned from that report.
- 2026-12-10: A page a person put in the staging area is never moved by music, and a page is never moved into a set that is approved or held by the sync. What a person did or approved stands.
- 2026-12-10: Read music for weak pages and a few reference pages, not for every page. Simulated: with three reference pages per candidate set, 26% of the pages are read. With every reference page, 44% are read, a few more pages match, and wrong sets score higher. Start with three.
- 2026-12-10: Staff width comes from our own detector, for every organization, with no flag. It is cheap, shows nothing, and the pass needs it for the pages of the sets too. It is a little noisier than homr's, so the levels above were picked with our own staff width.
- 2026-12-10: homr gets a Fly app of its own, not a place in the worker image. It is Python and needs 2 GB, the workers have run out of memory before, an app of its own has its own cost line, and it can be deleted if the test fails.
- 2026-12-10 (owner): homr's licence is fine. It is AGPL-3.0, the same as Notegruva, and the dependency policy was rewritten for that the same day, outside this change. Its weights are CC BY-SA 4.0: used unchanged, and credited in `apps/omr/README.md` as the policy asks.
- 2026-12-10: The comparison is TypeScript in `@notegruva/core`, pure and tested. The service only reads a page and returns its bar facts.
- 2026-12-10: Bar facts are a reduced copy of the notes. They are stored as a blob like the page image, not in the database, and tooling prints scores only.

## Open questions

None.
