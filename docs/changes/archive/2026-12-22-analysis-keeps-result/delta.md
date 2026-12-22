# Delta: analysis-keeps-result

Corrected while building, to say what the code does. The behavior is the one
approved in the proposal.

## docs/use-cases.md

### Added: *Guiding principle: never stop the work*, after the paragraph that starts "A small change on a set"

A set that has been analyzed once can be reviewed at any time, also while it is analyzed again. The voices, the pages and the verdicts from the last analysis stay on screen and can be worked with, and the new result takes their place in one step when it is ready. An open page stays open. What a person did while the analysis ran is kept. A page that came to the set meanwhile shows under *Hele settet* and gets its place in the voice table with the new result. If the new analysis fails, the set keeps its last result and shows **Feilet**.

### Changed: *2. Upload files*

Was:

> While an upload or the pipeline is running, the detail page hides the metadata section (cover, title, composer, arranger …), since it is empty or half-filled until the pipeline writes it. The metadata section and the voice table show once processing finishes.

Becomes:

> While a set is processed for the first time, the detail page hides the metadata section (cover, title, composer, arranger …), since it is empty or half-filled until the pipeline writes it. The metadata section and the voice table show once processing finishes, and stay from then on, also while the set is analyzed again.

### Changed: *2. Upload files*, the upload button

Was:

> **Last opp til Styreportalen** is not shown until processing has finished.

Becomes:

> **Last opp til Styreportalen** is not shown until processing has finished the first time. While the set is analyzed again it stays in its place, disabled.

### Changed: *UC-6*, when the list of voices is there

Was:

> The button is there once the pipeline is idle, not while any page is still processing.

Becomes:

> The button is there once the set has been analyzed the first time, also while it is analyzed again.

### Changed: *UC-6b: Split pages that belong to another song*

Was:

> Moving is disabled while either set is being processed, and the whole set cannot be moved this way: that is **Hører til…** or **Slå sammen**.

Becomes:

> Pages can be moved while either set is being analyzed again; only a set that is processed for the first time has to finish first. After a move from the page view, it stays open and shows the next page. When several pages are moved one after the other, each set is analyzed once, a few seconds after the last move. The whole set cannot be moved this way: that is **Hører til…** or **Slå sammen**, and those wait until the analysis is done.

### Changed: *Data model*, the note set

Was:

> pipelineStatus (file_processing → deduping → analyzing → storing → done | failed)

Becomes:

> pipelineStatus (file_processing → deduping → analyzing → storing → done | failed)
>   analyzedAt (nullable: when the set last got a finished result; it keeps that result while it is analyzed again)

### Added: *Data model*, the file, after `duplicateOfId`

versionPickedAt (nullable: when a member picked this version with "Bruk denne"; it stays in use after a new analysis)

## docs/spec/processing-pipeline.md

### Added: *Re-run entry points*, after the paragraph under the table

**A re-run works on a copy.** `note_sets.analyzed_at` says when the set last got a finished result. Phase 2 reads the set's pages into a `SetDraft` (`lib/set-draft.ts`) and clears the automatic values there (`clearAutomaticValues`: voices, categories and the links between versions, but nothing a person set and nothing on a page a person ignored). Dedupe, analyze and voice dedupe read and write the draft, so nothing a reader sees changes until the end. Then `commitDraft` (`lib/commit-draft.ts`) writes the pages, the set's title, credits, voice list, cover and `analyzed_at` in one short transaction that locks the rows. It never waits for a lock while it holds others: it gives up and tries again, for up to 6 s, so a verdict given at that moment cannot end in a deadlock. `files.updated_at` stays as it is, since it is the version of the page's image: an open lightbox would load every image again.

`mergeDraft` (`lib/set-draft-merge.ts`, pure) decides what is written:

- Read pages came or went since the draft was read: nothing is written, and the set waits for a new run. A page that is still being read does not count, since its own ready-check starts one.
- The run was stopped or replaced meanwhile (a page move, "Avbryt behandling", "Analyser på nytt"): nothing is written.
- What a person did during the run wins, value by value: a voice, a category, a page taken off its voice, a page ignored or included, a dragged order, a version taken out of its page.
- Among the versions of a page that the run links, the one in use is the last a person chose during the run (approved, "Bruk denne", marked for a new scan, taken off its voice). Otherwise it is the run's own answer, where an approval counts before a pick ("Bruk denne", `files.version_picked_at`), a newer pick before an older one, and both before the image rules (*Dedupe*).
- Everything else is the draft's.

A run that fails or is stopped writes nothing to the pages, so the set keeps its last result. A set's first run uses the same path; it just has no result to keep. `openRun` (`lib/note-set-ready.ts`) creates the run's stage rows and sets `pipeline_status` in one transaction with the set locked, so two machines never start the same run and a page move in between cannot leave a set that says it is analyzed with no run on it.

The set's page shows the header, the voice table, the voice list and the page moves whenever `analyzed_at` is set, whatever `pipeline_status` says. The status only decides the badge, the step line, the upload and the actions on the whole set. `set-pages-model.ts` holds what the page shows meanwhile: a page that is read again as the last result left it, and a page that came after the last result only under *Hele settet*, since no analysis has placed it. A lightbox holds its page by id through the new result (`use-lightbox-focus.ts`).

### Changed: *Re-run entry points*, a version a person picked

Was:

> The links between a page's versions are worked out again, so a "use this version" pick is not kept; only the versions that an off-voice or a flagged page already had keep their links.

Becomes:

> The links between a page's versions are worked out again, but a version a person picked ("Bruk denne", `files.version_picked_at`) or approved stays the one in use among the versions the run links. The versions that an off-voice or a flagged page already had keep their links.

### Changed: *Re-run entry points*, the re-extract route

Was:

> The reextract route resets the set's analysis like `rerunAnalysis`, then puts the pages back in the pull queue

Becomes:

> The reextract route drops the set's last run like `rerunAnalysis` (its result stays), and puts the pages back in the pull queue

### Changed: *Re-run entry points*, the reset

Was:

> which resets the set and calls `kickReadyCheck`

Becomes:

> which stops an active run, drops the last one (`dropLastRun`) and calls `kickReadyCheck`

### Changed: *Dedupe*, the reset before a re-run

Was:

> First, the reset before a re-run (`clearDuplicateLinks` in `note-set-ready.ts`, also used by the re-extract route) keeps one kind of link

Becomes:

> First, the reset of the draft a run works on (`clearAutomaticValues` in `set-draft.ts`) keeps one kind of link

### Changed: *Workers own their lifetime*, sets that wait for their analysis

Was:

> A page move needs this most: it kicks two sets at once, and in each of 10 moves in prod (12 Nov to 20 Dec 2026) one of the two waited more than 2 minutes, for the recovery sweep.

Becomes:

> "Still" counts from the last change to a page, the last page moved in (`pages_added_at`) and the last time a new analysis was asked for (`abort_requested`), since a re-run changes no page before it is done. A page move needs this most: it used to kick its two sets at once, and in each of 10 moves in prod (12 Nov to 20 Dec 2026) one of the two waited more than 2 minutes, for the recovery sweep. Now a move pokes nobody. `analyzeWhenStill` (`ingest-kick.ts`) makes sure a worker runs, and the worker takes each set when it has been still for 5 s, so a row of moves gives one analysis per set. For when every worker is busy reading pages, the web machine looks once, 30 s after the last move, and pokes a set that still waits.

### Changed: *Polling is light*, when the page is rendered again

Was:

> The page is rendered again (`router.refresh()`) only when the page count or the phase changes, never on a timer.

Becomes:

> The page is rendered again (`router.refresh()`) only when the page count or the phase changes, never on a timer. For a set that has a result only the page count and the end of the run count: the steps in between change nothing on the page but the step line, which the poll's answer carries.

## docs/spec/note-set-status.md

### Changed: *Page review*, a re-run and what a member decided

Was:

> A re-run leaves `manual` rows alone: the detection skips them, `resetNoteSetAnalysis` and the re-extract route keep their voice and category (`notIgnoredByHand`), and

Becomes:

> A re-run leaves `manual` rows alone: the detection skips them, `clearAutomaticValues` keeps their voice and category, and

### Changed: *Page review*, versions that lose their approval

Was:

> the dedupe stage and voice dedupe (`run-dedupe.ts`, `writeVoiceDuplicates`) clear the approval of the page they demote

Becomes:

> the dedupe stage and voice dedupe (both through `linkVersion` in `set-draft.ts`) clear the approval of the page they demote

### Changed: *Page review*, versions point straight at the one in use

Was:

> moves a demoted page's own duplicates along (`writeVoiceDuplicates` in `run-analyze.ts`)

Becomes:

> moves a demoted page's own duplicates along (`linkVersion`)

## docs/spec/batch-ingestion.md

### Changed: the page move, first bullet

Was:

> The source and an existing target must both be terminal (`done` or `failed`), share a `storage_mode`

Becomes:

> The source and an existing target must both have a result (`analyzed_at`) or be terminal (`pagesCanMove`), the pages that move must be read, and the two sets must share a `storage_mode`

### Changed: the page move, what happens to the two sets

Was:

> The source loses `cover_file_id` if the cover moved, then `rerunNoteSetPipeline` runs its Phase 2 again with manual overrides kept. The target gets `stampPagesAdded` (`pages_added_at`, and back to `file_processing` when it was finished, see *Review*) and a `kickReadyCheck`:

Becomes:

> The source loses `cover_file_id` if the cover moved. `queueAnalysis` (`lib/note-set-ready.ts`), in the move's own transaction, stops a run that is active on either set, since its draft has the wrong pages, and sends both to `file_processing`. They keep their last result, and a worker analyzes each one 5 s after its last move (*Workers own their lifetime* in `processing-pipeline.md`), with manual overrides kept. The target also gets `stampPagesAdded` (`pages_added_at`, see *Review*):

### Changed: the page move, links that go along

Was:

> so the ready-check clears them before a set's first run too, not only before a re-run (`clearDuplicateLinks`; the links of a page a person marked stay).

Becomes:

> and every run clears them on its draft, a set's first run too (`clearAutomaticValues`; the links of a page a person marked stay).

### Changed: the page move, the lightbox

Was:

> on the set's page the lightbox closes first (the staging area keeps it open with `moveOverLightbox`). Under it, **Flytt til usorterte** (`onMovePageToStaging`) closes the lightbox and runs `movePagesToStaging` for that page at once, the same call as the bar's button.

Becomes:

> the picker opens over the lightbox, as in the staging area. Under it, **Flytt til usorterte** (`onMovePageToStaging`) runs `movePagesToStaging` for that page at once, the same call as the bar's button. After either move the lightbox stays open on the next page (`use-lightbox-focus.ts`).

### Changed: the staging area's lightbox

Was:

> With `moveOverLightbox` the picker opens over the lightbox instead of closing it first (a Radix dialog mounted after the lightbox's portal lands on top, and the lightbox ignores keys from inside a dialog).

Becomes:

> The picker opens over the lightbox, as it does on a set's page (a Radix dialog mounted after the lightbox's portal lands on top, and the lightbox ignores keys from inside a dialog).

### Changed: the page move, when it is disabled

Was:

> Both are disabled while the set is processing or uploading.

Becomes:

> Both are disabled while the set is processed for the first time or uploading.
