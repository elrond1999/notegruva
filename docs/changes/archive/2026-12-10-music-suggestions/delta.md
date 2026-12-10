# Delta: Matching pages by their music, behind a flag

The text to add, change or remove in the two source-of-truth documents. One
entry per section touched. Name the section by its heading. Write the text as it
will stand in the document.

## docs/use-cases.md

### Changed: the paragraph "Notegruva also says where waiting pages may belong." (UC-7)

Was:

> About 40 % of pages carry neither a title nor a catalog number and get no suggestion; comparing them by their look is a possible later step.

Becomes:

> About 40 % of pages carry neither a title nor a catalog number and get no suggestion from their text. In an organization where the team has enabled music reading (WorkOS metadata `music: enabled`), such a page is also compared by its music with the note sets its own upload made or added to, right after the upload is sorted. When the bars on it line up clearly with the bars on pages of one set, the page is put in that set: that is part of sorting, not a suggestion. When the match is less clear, the page is suggested for that set, or for the two sets it fits, with the reason "samme musikk". A set that is approved or being published never gets a page by itself; there a clear match is a suggestion too. This works for wind parts. Percussion parts, scores and covers are rarely matched.

### Changed: *UC-10: See what the organization costs*

Was:

> the total so far, and what it is made of (fixed costs, reading pages, AI, publishing, work on deleted note sets, storage).

Becomes:

> the total so far, and what it is made of (fixed costs, reading pages, reading music, AI, publishing, work on deleted note sets, storage).

## docs/spec/organizations.md

### Added: the section *Music reading is opt-in per organization*, after *AI is opt-in per organization*

### Music reading is opt-in per organization

Reading the notes on a page costs machine time and is new, so it runs only for an org with the `music` feature flag (WorkOS metadata `music: enabled`, see *Organization feature flags*). The owner sets it. The reader is homr, on our own machine (`docs/spec/architecture.md`, *OMR service*). It is no AI vendor: no page leaves our machines, and the `ai` flag has nothing to do with it.

**What the flag gates.** The music pass after a batch is grouped, the pages it places and the suggestions it makes (*Batch ingestion* → *Matching by music*). Without the flag no page is read, no bar facts are stored, no page is placed by music and no music suggestion is made or shown. The staff width of a page is measured for every org: it is our own pixel code, costs 0.14 s a page and shows nothing.

**How it is enforced.** The pass asks `orgHasFeature(orgId, "music")` before it queues anything, and `loadStaged` asks again before it shows a stored match, so a flag that is removed hides the suggestions within a minute. Pages already placed stay where they are. The flag has no `scope`: nothing below the web app asks about it.

There is no setting for directors yet. The flag alone enables it while it is tried in one org. Before a paying org gets it, it needs a setting that shows what it costs.

### Changed: a sentence in *Deleting an organization*

Was:

> rows through the org's note sets and pages (`files`, `stage_runs`, `stage_timings`) and through its batches (`ingest_batch_documents`).

Becomes:

> rows through the org's note sets and pages (`files`, `stage_runs`, `stage_timings`, `omr_jobs`) and through its batches (`ingest_batch_documents`).

## docs/spec/architecture.md

### Added: the section *OMR service (Fly app)*, in *Runtime environments*, after *SFTP gateway (Fly app)*

### OMR service (Fly app)

`apps/omr` is a small Python service, deployed as its own Fly app (`notegruva-omr`), that reads the music on a page with homr and answers with the page's **bar facts**: for each bar its rhythm, attack positions, dynamic marks and pitch classes, plus the key and where each system starts. Like the SFTP gateway it holds no policy and never sees an org, a set or a title. It asks the web app for work (`POST /api/omr/claim`, shared secret `OMR_SECRET`), downloads the cleaned page from the path in the answer (`GET /api/omr/page?file=<id>`, which serves a page only while the service has it claimed), reads it, and posts the bar facts or the failure to `/api/omr/result`. A failure is named by its kind only (`NoStaffs`, `PageTimeout`, an error's class name), never by its message. A page that takes more than four minutes is given up. Without `OMR_SECRET` in the web app the four routes answer 404.

homr's own output (MusicXML, its log, a teaser image) holds the notes of the page. It stays in a temp folder that is deleted after each page, everything homr prints is thrown away, and the service logs page ids, timings and the kind of a failure only.

It has no always-on machine and nothing connects to it (no Fly service). The web app starts one machine (`performance-2x`, 4 GB) through the Machines API when it queues reading work (`lib/omr-machine.ts`, with `OMR_MACHINES_TOKEN`, a deploy token of the OMR app: the web app's own token does not reach another app). The service stops itself after two minutes with nothing to claim, like a worker, and after four hours whatever happens. It has no database, so when it stops it tells the web app how long it lived (`POST /api/omr/stopped`), and the web app writes its `machine.life` row. homr's ONNX sessions are held to two threads each: with its defaults every session uses every core.

The periodic sweep (`/api/ingest/sftp/sweep`) is the safety net (`sweepMusicPass`): it starts the machine again while pages wait, makes the verdicts for a batch whose last answer was lost, and gives up a page that has waited two hours, so nothing waits for ever when the machine cannot start.

### Added: two rows in the table of *What lives where*, after "Pipeline stage definitions"

| Comparing pages by their music (bar facts, the bar score, the plan and the verdict) | `packages/core/src/music/` | Pure functions over bar facts; the web app does the I/O (`lib/music-pass.ts`) |
| Reading the music on a page (homr) | `apps/omr/` | Python, its own Fly app; holds no policy |

## docs/spec/processing-pipeline.md

### Added: a paragraph at the end of *Extract*

**Staff width.** Extract also stores `staffWidth` in its result: the median length of the page's staves as a share of the page width (`detectStaves`, `@notegruva/image`), or null when no staves are found. About 0.14 s a page. It is what *Matching by music* uses to pick candidates.

### Added: a bullet in *Cost telemetry*, after **`worker.drain`**

- **`omr.page`**: one row per page the OMR service read, written by `/api/omr/result`, with the service's wall time for the page as `durationMs`, `detail.machine` and `detail.failed`. `note_set_id` is the set the page sits in then (the holder of unsorted pages, most often); the report follows the page to the set it is in when the report is made. When the OMR machine stops, `/api/omr/stopped` writes its `machine.life` row (group `omr`). `cost-report.mts` prices these as a column of their own, reading music (`omr.page` seconds times the machine's price, times that group's own overhead factor: its life over its reading time, never under 1), and the *Kostnad* tab shows it as **Notelesing**.

## docs/spec/batch-ingestion.md

### Added: the section *Matching by music*, after *Suggestions*

#### Matching by music

For an org with the `music` flag (*Organizations* → *Music reading is opt-in per organization*), a page with no usable text gets one more chance: the music printed on it. Decided 2026-12-10 after a study on six batches (`docs/ideas/grouping-by-music.md`).

- **When.** Right after a batch is grouped (`lib/music-pass.ts`), for each page the batch left unsorted. Not for pages of earlier batches, and never for a page a person put in the staging area (those sit in a holder of their own, a `moved` batch, which the pass skips). The candidates are the note sets that received pages of this batch, and no others: staff width only holds inside one scan session, and music across sessions only works for first pages.
- **Staff width first.** A set is a candidate for a page only when one of its **named pages** from this batch (a page whose own title or running title says the set's title, or that prints the same catalog or order number as such a page) has a staff width within 1% of the page's (`staffWidth`, see *Extract*). A page with no staff width is not matched. This costs nothing and removes most sets.
- **Reading.** The pass queues the page, and up to three named pages of each candidate set (the same printed page number first, then the nearest staff width), as rows in `omr_jobs`, and starts the OMR machine. A page that has bar facts is not read again. A page that was handed out three times and never answered for is given up, and so is one that has waited two hours; the pass goes on without it.
- **Scoring.** When the last of the batch's pages is answered for (`/api/omr/result`), the plan is worked out again from the rows as they are then, so a page someone moved in the meantime is no longer in it. `musicMatch` (`@notegruva/core`, pure) lays the bars of the page beside the bars of each reference page at every offset and adds up, bar by bar, how well rhythm, attack positions, dynamic marks and consonance agree. A set's score is the mean of its two best reference pages. The best set and the next one are stored in `music_matches` when the best scores at least 8.
- **A clear match places the page** (`MUSIC_PLACE`: a score of at least 30, and at least 10 above the next set's). The page goes into the set through `placeStagingPages`, as when a person takes a suggestion, and `music_matches.placed_at` is stamped. This follows the rule for placing a page (*Unsorted pages*): very likely to belong. Two things make it a suggestion instead: the set is approved (its approval covers every page it has), or the Styreportalen sync holds it. What a person approved or is publishing does not change by itself. A page's verdict is made once (`music_matches` has one row per page): a second run changes nothing.
- **An unclear match is a suggestion** (`MUSIC_SUGGEST`: a score of at least 8). `loadStaged` adds it beside the text ones, with the reason "samme musikk". When the next set is within 5 of the best, both are named and the person picks (**Velg notesett…**). A text suggestion for the same page wins. **Legg i notesettet** and **Ikke her** work as for any suggestion and are logged with `from: "music"`.
- **How we know if it is right.** A placed page that is no longer in the set it was placed in (a person moved it) counts as a wrong placement, and a refused suggestion as a wrong suggestion. `pnpm ops music-report` counts both.
- **What it is not.** It never matches a page with a set from another batch. It cannot tell that a page's song has no set at all, so the bar for placing is high: two pieces that share music on purpose (a medley and the song it quotes) score far above it, and only the distance to the next set and the staff width tell them apart. Unpitched percussion, scores and covers read badly and rarely match.
- **Bar facts are a copy of the notes.** They are stored as a blob (`bars`), not in the database, and are treated like the page image: tooling prints scores and counts, never the facts (*Organizations* → *Pages shown to a development agent*). They are deleted with the page, the set or the org.
- **Trying it and judging it.** `pnpm ops music-pass --batch <batchId>` runs the pass on a batch that is already grouped; it measures missing staff widths first, and its dry run says how many pages it would read. It refuses a batch of an org without the flag. `pnpm ops music-report --days N` prints pages read, pages placed, placed pages a person moved out again, suggestions made, taken and refused, and the cost.

Simulated on the study's six batches with running titles in place (levels picked on the same data): music read for about a quarter of the pages. Of the 70 hard pages that got a score, 12 were clear matches, all to the right set; 21 were suggested for one set, all right; 23 were close calls where the best set was right for 12; 14 scored under 8. The highest score a wrong set got was 15.

## docs/spec/storage-and-database.md

### Added: a row in the table of *Blob categories*

| `bars` | The bar facts the OMR service read from the page (see *Batch ingestion* → *Matching by music*). A reduced copy of the notes: never printed by tooling | JSON |

### Added: two tables in *Schema*, after the paragraph on batch ingestion

Matching by music adds two tables (*Batch ingestion* → *Matching by music*):

- **`omr_jobs`** (`file_id` primary key with `ON DELETE CASCADE`, `batch_id`, `status` `pending` / `claimed` / `done` / `failed`, `claimed_at`, `attempts`, `error`, `scored_at`, `created_at`): the pages waiting to be read, and the ones that were. A claim older than 5 minutes is given out again, three times at most (`attempts`). `error` is the kind of a failure. `scored_at` says the page's batch has had its verdicts, so the sweep does not make them again.
- **`music_matches`** (`file_id` primary key and `note_set_id`, both with `ON DELETE CASCADE`, `org_id`, `score`, `next_note_set_id` with `ON DELETE SET NULL`, `next_score`, `placed_at`, `created_at`; one row per page): the set a page's music matched, the next best one, and when the match placed the page (null for a suggestion).

## docs/spec/operations.md

### Added: three rows in the table of *Environment variables*

| `OMR_SECRET` | none | Shared secret between the web app and the OMR service. Without it `/api/omr/*` answers 404 and the music pass queues nothing. |
| `OMR_APP` | `notegruva-omr` | The Fly app whose machine the music pass starts. |
| `OMR_MACHINES_TOKEN` | none | A deploy token of the OMR app, for starting its machine. Without it no machine is started (in local development the service is run by hand). |

### Added: a sentence at the end of the first paragraph of *Cost alerts*

The OMR machine stops itself in the same way and is watched by the same checks: `checkWorkerHours` counts the `omr` group, and `fly-cost-watch.yml` also looks at the `notegruva-omr` app (with the repo secret `FLY_OMR_API_TOKEN`, a deploy token of that app; without it that step warns and passes).
