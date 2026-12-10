# MusicXML from scans (reading the notes themselves)

Today the pipeline reads the text on a page and looks at the staves only as shapes (how many, where). Music reading software (OMR) goes further: it turns a scanned page into MusicXML, a file that holds the notes as data. With that, music can be transposed, re-drawn, played back and compared.

**Verdict: parked (owner, 2026-12-09).** It runs on our pages and reads the start of each staff well, but it does not yet give us anything we need badly enough to pay for the extra work per page. The likely reason to come back is score and voices (see below).

## What the spike showed

homr 0.7.1 (open source, runs on our own machine, no AI vendor) on *Theme From Spider-Man*: 27 parts, one page each, 70 bars, Hal Leonard, clean print.

| what | result |
|---|---|
| Key signature at the start | right on 25 of 25 pitched parts, and it matches the part's transposition (C parts 1 flat, B♭ parts 1 sharp, E♭ parts 2 sharps, F horns none) |
| Clef at the start | right on 25 of 25 pitched parts |
| Time signature | 4/4 on all 25 pitched parts |
| Barlines per line | same as our pixel detector on all but 3 full-width lines of the pitched parts; on those 3 (two horn parts) the 70-bar total says homr is right |
| Bar total per part | exactly 70 on only 11 of 27 |
| Speed | 9 to 18 s per page on an M2 Max, CPU only, about 2 GB of memory |

Why the bar total fails:

- **Multi-bar rest numbers.** A "2" was read as "7" on five parts, and four rests were not seen as multi-bar rests at all. Reading the number above the rest with PaddleOCR, as the director-score spike does, works better.
- **Two staves on one row.** The last row of these parts holds the "To Coda" end and the coda side by side. homr finds both but reads a bar or two of nonsense from each. Cut out one at a time they read right (49 of 54), and the other 5, all two-bar staves, gave "No staffs found".
- **Percussion.** Staves with no pitch are not supported: both percussion parts came out as bass clef with made-up keys and rests.

Not measured: whether the notes themselves are right. The spike printed totals only, because the notes of a real page must not reach an AI model and an agent ran it. Papers on other engines report wrong notes on every page.

Run it again: `apps/web/scripts/spike-homr/run.sh <dir> [expected bars]`. Engines, licences and traps: the `omr-docs` skill.

## What it could be used for

- **Score and voices, both ways** (`director-score.md`). Those spikes cut and paste pictures of bars. Notes as data would lift their limits:
  - a concert-pitch score could be transposed into parts (a picture cannot be transposed);
  - a shared staff ("Fl. 1/2", divisi) could be split into one part per player;
  - parts from a low-resolution score would be drawn fresh instead of enlarged six times;
  - a score from parts would line up beat by beat, not only bar by bar, and could be condensed to fewer staves;
  - a missing voice could be written from a near one (E♭ horn from F horn).

  All of these print new music from what the engine read, so every wrong note ends up on a music stand. They need a note accuracy we have not measured, and a person to proofread.
- **A smaller step with no proofreading:** keep cutting pictures, and use the engine only to find things. Its barlines were right where the pixel detector over-counted, and it names the key and clef of every staff, which the picture spikes guess from repeated pixels.
- **Wrong-instrument check.** The key at the start of a part says which transposition it is written in. A part labelled "Clarinet B♭" with the key of a C part is mislabelled or misread.
- **Completeness.** Every voice of a piece has the same number of bars (`measure-count-completeness.md`). The engine's barlines help; its multi-bar rest numbers do not.
- **Grouping.** Which piece does a page with no title belong to? Studied on 2026-12-10 on 840 pages: `grouping-by-music.md`. That study also measured what this one left open: on our wind pages homr reads the rhythm of about 99% of bars the same on two scans of a page, and 7% of pages give no result.

## Before building on it

- **Licence.** homr and Audiveris are AGPL-3.0. That is allowed: the repo itself is AGPL-3.0 since 2026-12-05, and the dependency policy (`docs/spec/architecture.md`) was rewritten for that on 2026-12-10 (owner). homr's weights are CC BY-SA 4.0, so they need credit in the README of the app that uses them.
- **Notes as text.** A MusicXML file of a real page holds its notes, and homr also prints them to the terminal. Development tooling must keep both away from an agent (the spike scripts send them to files and print totals).
- **Note accuracy.** Measured on 2026-12-10 on public-domain string quartet parts (76 pages, clean and scan-like): 99% of bars with the right rhythm, 98.5% with the right pitches. That is the best case, close to what homr was trained on. On our own pages only the rhythm could be checked (two scans of one page agree on 99% of bars for wind parts, 88% for unpitched percussion). A person must still proofread anything a musician plays from.
- **More sets.** Run on 903 pages of six batches on 2026-12-10 (`grouping-by-music.md`): 7% gave no result. Old or handwritten sets are still not tried.
- **Audiveris** has not been run on our pages. It is slower but older and more complete.
- **Cost.** 9 to 18 s per page is about as much as a page costs to process today, on a faster machine than a worker.
- **Copyright.** Re-drawn or transposed music is a new copy of the publisher's work. Like the director score, it should be the director's own action, not something synced on its own.
