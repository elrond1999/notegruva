# Grouping pages by the music on them

Grouping uses only the text on a page: title, arranger, footer numbers, scan order (`docs/spec/batch-ingestion.md`, *Grouping*). A page with no such text is left unsorted or follows the page before it. Could the music itself say which piece a page belongs to?

**Result of the study (2026-12-10, no decision yet): yes, but it is the third thing to build, not the first.** Two cheaper signals came out of the same study, and they cover most of what the music covers.

## The data

Six hard printer batches from production: 1,700 pages, 1,404 not ignored, 905 not duplicates. homr (`musicxml-omr.md`) read 840 of the 905. "Right" means the set a page sits in today, after cleaning (split sets joined, two mixed sets left out). Only 13 of the pages were ever placed by a person, so the truth is mostly the machine's own.

A grouping replay leaves 291 pages unsorted or wrong. 180 pages are "evidence-poor": no title that matches their set and no catalog or order number. These are the pages a new signal must place.

## Three signals

| signal | cost | what it gives | where it fails |
|---|---|---|---|
| **Text we read but do not use** | none, the OCR is stored | A header or footer that prints the song name with a page number ("Mambo - 2"): 78 pages, 0 wrong. A part label that only one piece of the batch prints: 45 more. Shared words and bar numbers: 39 more. Together 162 of 180 right, 1 wrong. | The label rule breaks when sets from other batches are candidates (42 right, 7 wrong). The shared-words rule needs a margin. |
| **Staff width** (how long the staves are, as a share of the page) | 0.14 s a page with our own detector (`spike-director-score/detect.mts`), no music reading | Pages of one printing have the same staff width: within 1% for 86% of same-piece pairs and 4% of different-piece pairs (homr's staff boxes: 91% and 4%). A stray page planted in a set is flagged 93% of the time at 1% false flags (measured with homr's boxes; ours differ from them by a median 0.4% and find staves on 782 pages where homr reads 840). | Places nothing by itself. Blind inside one book or publisher series. Does not hold across batches (a second printing of the same piece has another width). Weak for small sets and for sets that mix score and parts. |
| **Music fingerprint** (bar by bar rhythm and dynamics from homr, lined up between two pages) | about 15 s a page, 2 GB, an AGPL engine | The nearest other page is the same piece for 97% of wind pages. With the staff-width check and no text at all: 138 of 180 right, 0 wrong. Names the right piece for 20 of 22 known strays. Works across batches for first pages. | Percussion (72%), scores and covers, exercise books. Page 2 of one part shares no bars with page 1 of another, and most reference pages are page 1. 7% of pages give no result. |

All three together: 170 of 180 right, 3 wrong, 7 not placed (thresholds set on the other five batches each time). Text alone: 162, 1, 17. So on top of the text rules, the music adds 8 to 11 pages here.

homr reads our scans well: two scans of the same wind page agree on the rhythm of 99% of bars (82 pairs). On unpitched percussion 88%.

## What the music is good for, then

- **A second opinion that does not depend on text.** It catches strays that text grouping put in the wrong set, and names where they belong. Compare a page against the set's pages whose own text names the set, or strays vouch for each other.
- **Checking duplicates.** Two scans of one page agree on 97% of bar rhythms, two different pages on 17%.
- **Finding a piece across batches**, for first pages.

It cannot tell that a page's piece has no set yet. Text can.

## Reading music only where needed

The music need not be read on every page. Staff width is cheap enough for all pages, and it picks the candidates: for a weak page, only sets with the same staff width, and of each such set only two or three pages. Simulated on the same six batches (thresholds picked on the same data):

| plan | pages homr reads | of the 180 hard pages: right / wrong |
|---|---|---|
| All text rules, then music, 2 reference pages a set | 9 to 11% | 171 / 0 |
| Running titles only, then music, 3 reference pages a set, our own staff width, score at least 20 | 26% | 111 / 0 (78 by running title, 33 by music) |
| The same with score at least 15 | 26% | 125 / 0 |
| The same with every reference page and score at least 15 | 44% | 127 / 10 |

Fewer reference pages also means fewer chances for a false high score, so the bar and the number of reference pages must be tuned together.

## Found on the way

- **About 90 of the 499 duplicate flags in these batches look false** (28 of 104 checked by stored text). Pages of a carol book are hidden as duplicates of other carols; parallel parts and clef variants too. Two batches hold most of them.
- A stray on no list: a *Guardians of the Galaxy* page sits in *Crazy Train*.
- 74 of the 291 pages are lone pages that read their own title, and 49 read a title no set has. They need no new signal.

## Limits of the study

One band, six batches, two pieces hold many of the pages. The truth was cleaned by the same agents that scored against it. The placement counts use thresholds set on the other five batches. The staff-width and nearest-page numbers were set and scored on the same data.

## If we build

Proposed on 2026-12-10 as two changes, both approved the same day:

1. `docs/changes/archive/2026-12-10-running-titles/` (built): the running-title rule, for everyone, no flag. Only a line that prints a page number counts; the replay of 33 batches is in the spec (*Running titles*). The part label rule is left out: when a page's own song is not in the batch it picks a wrong one (16 of 178 tried).
2. `docs/changes/archive/2026-12-10-music-suggestions/` (built, not deployed yet): staff width plus music for unsorted pages, behind a `music` flag, with a cost line of its own. A clear match moves the page, an unclear one is a suggestion (owner, 2026-12-10). The AGPL question is answered: the dependency policy allows it since 2026-12-10.

Later, if the test earns its keep: staff width and music as a check on pages already in a set (strays, false duplicates).

## Run it again

`apps/web/scripts/spike-omr-grouping/`: `run-homr.sh` reads many pages (the header says how), `fingerprints.py` scores every pair of pages and prints totals only. The MusicXML and homr's logs hold the notes of real pages: never print or open them in an agent session (`omr-docs` skill).
