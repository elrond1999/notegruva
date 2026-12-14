# Delta: No set approval

## docs/use-cases.md

### Changed: Core concept: Note sets → Status (counts line)

Was:

> and as counts at the top of the home page ("2 behandles · 3 mangler stemmer · 1 klar til godkjenning · 4 godkjent · 12 publisert")

Becomes:

> and as counts at the top of the home page ("2 behandles · 3 mangler stemmer · 4 til gjennomgang · 1 klar til opplasting · 12 publisert")

### Changed: Core concept: Note sets → Status (the table, rows 3 to 5)

Was:

> | 3 | Missing voices | **Mangler stemmer** | Processing is done, but the overview lists voices with no pages, or some voice looks like it is missing pages ("kan mangle sider"). | The director adds the pages, corrects the assignments, or decides it is fine and approves anyway. |
> | 4 | Complete with voices | **Klar til godkjenning** | Processing is done and nothing is known to be missing. A set without an overview page lands here too (there is nothing to check against), and says so: in the status line on cards and lists, and above the voice table on the set's own page. So does a set that holds only a score and no parts: its status line says "kun partitur". | A member approves. |
> | 5 | Human approved | **Godkjent** | A member has looked the set over and signed it off with **Godkjenn**. This is what allows the sync. | The director synchronizes. |

Becomes:

> | 3 | Missing voices | **Mangler stemmer** | Processing is done, but the overview lists voices with no pages, or some voice looks like it is missing pages ("kan mangle sider"). | The director adds the pages or corrects the assignments. If the ensemble really has no third horn, the set can be uploaded as it is. |
> | 4 | In review | **Til gjennomgang** | Processing is done and nothing is known to be missing, and some page has no verdict yet (see *Page review*; the cover, the overview, older versions and ignored pages do not count, a page with no voice does). A set without an overview page lands here too (there is nothing to check against), and says so: in the status line on cards and lists, and above the voice table on the set's own page. So does a set that holds only a score and no parts: its status line says "kun partitur". | A member gives every page a verdict. |
> | 5 | Reviewed | **Klar til opplasting** | Every page has a verdict: approved, or marked for a new scan. The cover, the overview, older versions and ignored pages do not count. | The director uploads. |

### Changed: Core concept: Note sets → Status (the rules)

Was:

> - **New pages send a set back.** An approval and a sync stand for the pages the set had at the time. When pages arrive later (sorted in from a batch, moved in by a review decision, or dropped straight onto the set), the set is processed again and comes back as *Mangler stemmer* or *Klar til godkjenning*: someone has to look again, approve again, and sync again. Nobody has to remember to reset anything.
> - **Approval is a human decision, not a computed one.** It is allowed from *Mangler stemmer* too: the director may know the ensemble has no third horn. Any member can approve, since reviewing is ordinary work, and any member can also upload an approved set to the archive (with the ensemble's stored archive login, or their own when none is stored). The approver and the time are recorded and shown on the set's page, and an approval can be withdrawn with **Fjern godkjenning**.

Becomes:

> - **New pages and new approvals send a set back.** A sync stands for the pages the set had, and the pages that were approved, at the time. When pages arrive later (sorted in from a batch, moved in by a review decision, or dropped straight onto the set), the set is processed again and comes back as *Mangler stemmer* or *Til gjennomgang*. When a member approves more pages after an upload, the set shows *Til gjennomgang* or *Klar til opplasting* again until it is uploaded again. Nobody has to remember to reset anything.
> - **Pages are approved, sets are not.** A member approves pages one at a time (*Page review*), and the upload sends the approved ones. There is no sign-off on the whole set. Any member can review, and any member can upload a set to the archive (with the ensemble's stored archive login, or their own when none is stored), from *Mangler stemmer* too.

### Changed: Core concept: Note sets → Status (pages with no voice)

Was:

> The set still reaches *Klar til godkjenning* when no voice is missing, and it can still be approved.

Becomes:

> The set still reaches *Til gjennomgang* when no voice is missing, and it can still be uploaded.

### Changed: Core concept: Note sets → Status (Trenger tilsyn)

Was:

> Sets in *Trenger tilsyn* (UC-7) keep their status underneath, but cannot be approved until the director has said where the pages belong.

Becomes:

> Sets in *Trenger tilsyn* (UC-7) keep their status underneath, but cannot be uploaded until the director has said where the pages belong.

### Changed: Scores (a set with only a score)

Was:

> the status is *Klar til godkjenning* with "kun partitur".

Becomes:

> the status is *Til gjennomgang* (or *Klar til opplasting* once its pages are reviewed) with "kun partitur".

### Changed: The home page (card statuses)

Was:

> **Samler sider**, **Behandles**, **Mangler stemmer**, **Klar til godkjenning**, **Godkjent**, **Laster opp**, **Publisert**, or **Feilet** when processing failed.

Becomes:

> **Samler sider**, **Behandles**, **Mangler stemmer**, **Til gjennomgang**, **Klar til opplasting**, **Laster opp**, **Publisert**, or **Feilet** when processing failed.

### Changed: Workflow → 4. Review (status line)

Was:

> ("Mangler stemmer: mangler Tuba, Horn 2", "Klar til godkjenning: 14 av 14 stemmer")

Becomes:

> ("Mangler stemmer: mangler Tuba, Horn 2", "Til gjennomgang: 14 av 14 stemmer")

### Removed: Workflow → 4. Review (the set's Godkjenn)

> When the director is satisfied, they click **Godkjenn**. The set becomes *Godkjent*, the approver and time are shown, and the sync button becomes available. **Fjern godkjenning** takes it back to review.

The set has no sign-off any more. The upload button is there from the start; what it sends is decided by the page verdicts.

### Changed: Workflow → Rescans

Was:

> A mark is a note for whoever stands at the scanner, not a gate: the set can still be approved and uploaded.

Becomes:

> A mark is a note for whoever stands at the scanner, not a gate: the set can still be uploaded (the marked page stays in Notegruva).

### Changed: Workflow → Page review (opening)

Was:

> Approving a set is one decision about many pages. To make it safe, a member can also judge each page on its own, once, and never has to look at it again.

Becomes:

> Pages are approved one at a time, and the upload sends the approved ones. A member judges each page on its own, once, and never has to look at it again.

### Changed: Workflow → Page review (verdicts on the set's page)

Was:

> Page approvals are a checklist for the reviewer, not a gate: **Godkjenn** on the set stays the sign-off that allows the sync, and it can be given at any point. They also decide what goes up: **Last opp til Styreportalen** sends only the voices whose pages are all approved (see *5. Synchronize to the archive*).

Becomes:

> Page approvals decide what goes up: **Last opp til Styreportalen** sends only the approved pages (see *5. Synchronize to the archive*). When every page has a verdict, the set is *Klar til opplasting*.

### Changed: Workflow → Page review (image edits)

Was:

> Until then the text read from the page, the voices and the duplicates are the ones from before the edits, and the set can not be approved or synchronized.

Becomes:

> Until then the text read from the page, the voices and the duplicates are the ones from before the edits, and the set can not be synchronized.

### Changed: Workflow → 5. Synchronize to the archive (opening)

Was:

> Once a set is processed, reviewed and approved, the director synchronizes it

Becomes:

> Once a set is processed and its pages reviewed, the director synchronizes it

### Changed: Workflow → 5. Synchronize to the archive (when it is allowed)

Was:

> Synchronization is only available once processing is `done`, the set has a title, and a member has approved it (and no pages have arrived since the approval).

Becomes:

> Synchronization is only available once processing is `done`, the set has a title, no review question is open (*Trenger tilsyn*), no edited page waits for **Analyser på nytt**, and at least one page is approved (**Last opp alle stemmer** needs no approved page).

### Changed: Workflow → 5. Synchronize to the archive (approved pages only)

Was:

> **Only approved pages, unless the director asks for all.** A set can be approved while page review is still going on, for example when a member processed it and checked most of it. **Last opp til Styreportalen** sends

Becomes:

> **Only approved pages, unless the director asks for all.** A set can be uploaded while page review is still going on, for example when a member checked most of it. **Last opp til Styreportalen** sends

Was:

> **Last opp alle godkjente** on the home page (and **Last opp til Styreportalen** for ticked sets) works the same way, with the same arrow; with approved pages only, a set where no voice has an approved page is not uploaded, and the home page names it.

Becomes:

> **Last opp til Styreportalen** for ticked sets on the home page works the same way, with the same arrow; with approved pages only, a set where no voice has an approved page is not uploaded, and the home page names it.

### Changed: Workflow → 5. Synchronize to the archive (upload every approved set at once)

The paragraph that starts "**Upload every approved set at once.**" becomes:

> **Upload several sets at once.** The director ticks the sets on the home page and presses **Last opp til Styreportalen** in the selection bar. One click logs in to the archive if needed, checks the voice list and the archive's entries once for all the sets together (the director confirms the missing voices, and chooses an entry for any set whose match is not certain, in one list, not once per set), then uploads the sets one after the other. The check and the question are kept on the server, like a single set's: the director may leave the page while it checks or before answering, and nothing is lost. The pill in the top bar shows the run ("4 notesett") and then asks for the answer on every page ("1 venter på svar"), with the same form as on the home page; the answer can be given in either place, by any member, also days later. Only one such run is open per organization at a time, so a second member sees the same question and not a new one. Two sets in the run with the same title go into one entry. The sets then show in the top bar's queue pill (above) with their progress and result. A set that fails does not stop the others; an expired login does stop the run.

(The sentences about **Last opp alle godkjente (N)**, who sees it, which sets it counts, and "the next click picks up the sets that are still approved" go: the button is gone.)

### Changed: Batch ingestion → step 6 (the email)

Was:

> (*Mangler stemmer: mangler Tuba, Horn 2*, *Klar til godkjenning: 14 av 14 stemmer*, *Feilet*) and, when the set has pages with no voice, how many (*5 ukategorisert*), so the reader knows before opening the app which sets need pages and which only need a sign-off.

Becomes:

> (*Mangler stemmer: mangler Tuba, Horn 2*, *Til gjennomgang: 14 av 14 stemmer*, *Feilet*) and, when the set has pages with no voice, how many (*5 ukategorisert*), so the reader knows before opening the app which sets need pages and which only need a look.

### Changed: The staging area (pages with no title)

Was:

> Nobody can approve or match a set that has no name

Becomes:

> Nobody can upload or match a set that has no name

### Changed: Scenario: syncing to the archive

Was:

> The director has finished digitizing a song — every page processed, classified, reviewed, and the set approved. They click synchronize.

Becomes:

> The director has finished digitizing a song — every page processed, classified and reviewed. They click synchronize.

Was:

> they approve and sync again: only that voice is uploaded

Becomes:

> they approve the new pages and sync again: only that voice is uploaded

### Removed: Scenario: syncing to the archive (approved by someone else)

> When several sets were approved by someone else during the week, the director does not open each one: **Last opp alle godkjente** on the home page uploads them all in one run (*Workflow* → *5*). To upload only some of them, they tick those cards and press **Last opp til Styreportalen** in the selection bar.

Becomes:

> When several sets were reviewed by someone else during the week, the director does not open each one: they tick those cards on the home page and press **Last opp til Styreportalen** in the selection bar (*Workflow* → *5*).

### Changed: UC-6b (moving pages to another set)

Was:

> A set that was approved loses its approval, since the pages it was approved with are not all there any more; a set that receives pages shows **Nye sider**

Becomes:

> A set that receives pages shows **Nye sider**

### Changed: Data model (note set)

Was:

> tell "Mangler stemmer" from "Klar til godkjenning")
>   approvedAt, approvedBy (nullable — the human sign-off; stale once pages
>       arrive after it. The status itself is derived, never stored: see

Becomes:

> tell "Mangler stemmer" from "Til gjennomgang")
>   (The status is derived, never stored: see

(The exact lines around these are re-read when the delta is applied, so the block stays well formed.)

### Changed: The home page (sort order)

Was:

> **Nærmest ferdig** (the default: sets still being read first, then approved sets, which only wait for the upload. Then the sets that wait for an approval, and here the ones with an overview page come before every set without one: only they can be checked against a voice list, so they are the ones the director can approve with most confidence.

Becomes:

> **Nærmest ferdig** (the default: sets still being read first, then sets that are *Klar til opplasting*, which only wait for the upload. Then the sets in review, and here the ones with an overview page come before every set without one: only they can be checked against a voice list, so they are the ones the director can upload with most confidence.

### Changed: The home page (filter chips)

Was:

> (**Mangler stemmer 3**, **Klar til godkjenning 5**, **Publisert 40**)

Becomes:

> (**Mangler stemmer 3**, **Til gjennomgang 5**, **Publisert 40**)

### Changed: The home page (a set's page on a phone)

Was:

> and the next step (**Godkjenn**, then **Last opp til Styreportalen**) is a wide button pinned to the bottom of the screen, in reach of a thumb.

Becomes:

> and the next step (**Last opp til Styreportalen**) is a wide button pinned to the bottom of the screen, in reach of a thumb.

### Changed: Selecting several sets (the bar)

Was:

> The bar at the bottom offers **Godkjenn** for the ticked sets that are ready for approval, and (for directors) **Last opp til Styreportalen** for the ticked sets that are approved. Each button says how many of the ticked sets it applies to ("Godkjenn (2 av 3)") and leaves the others alone. After **Godkjenn** the sets stay ticked, so the director can upload them right away. The upload is the same run as **Last opp alle godkjente**, only for the ticked sets.

Becomes:

> The bar at the bottom offers (for directors) **Last opp til Styreportalen** for the ticked sets that are ready to upload (processing done, a title, no open review question, at least one approved page). The button says how many of the ticked sets it applies to ("Last opp til Styreportalen (2 av 3)") and leaves the others alone.

## docs/spec/note-set-status.md

### Changed: Note set status (the derivation table)

Was:

> | `synced` | `external_ingest_status = done` and `external_ingested_at` is not older than the content |
> | `approved` | `approved_at` is set and not older than the content |
> | `missing_voices` | the voice summary lists missing voices or voices that may be missing pages |
> | `voices_complete` | otherwise |

Becomes:

> | `synced` | `external_ingest_status = done` and `external_ingested_at` is not older than the content |
> | `missing_voices` | the voice summary lists missing voices or voices that may be missing pages |
> | `in_review` | some page counts and has no verdict (not ignored, not an older version, not the cover or the overview, neither approved nor marked for a new scan) |
> | `reviewed` | otherwise |

### Changed: Note set status ("the content")

Was:

> "The content" is `contentChangedAt` = the newer of `pages_added_at` (sorting or a review decision added pages; pages moved in by a merge keep their old `created_at`, so this stamp is what counts) and the newest `created_at` among the set's non-ignored pages (a drop straight onto the set). A sign-off or a sync older than that is stale and ignored, which is how new pages send a set back to review without any flag being cleared.

Becomes:

> "The content" is `contentChangedAt` = the newest of `pages_added_at` (sorting or a review decision added pages; pages moved in by a merge keep their old `created_at`, so this stamp is what counts), the newest `created_at` among the set's non-ignored pages (a drop straight onto the set), and the newest `page_approved_at` among them (a page approved after the upload). A sync older than that is stale and ignored, which is how new pages and new approvals send a set back without any flag being cleared. The list pages get the newest `page_approved_at` and the number of unreviewed pages (`lib/note-set-review-sql.ts`; the set's own page counts the same with `reviewFacts` in `lib/page-verdict.ts`) from the same per-set aggregate query that already gives the page count, so a verdict writes one row and nothing else (see *Fast requests on the web machine*).

### Removed: Note set status (`approved_at` / `approved_by`)

> - **`approved_at` / `approved_by`**: the human sign-off, stamped by the `approveNoteSet` server action (any member; `approved_by` is their email, like `org_allowed_senders.added_by`) and cleared by `unapproveNoteSet`. Approving requires `pipeline_status = done` and no pending review. `POST /api/ingest/external` refuses with `NOT_APPROVED` unless `isApprovalCurrent` (`lib/note-set-approval.ts`) holds, the same rule the status uses.

No code reads the columns any more. They stay in the database for one release, since a rolling deploy keeps old machines that still select them, and are dropped after that. In their place:

> `POST /api/ingest/external` and the bulk route refuse a set that is not ready (`NOT_READY`: processing not `done`, a pending review, or a stamped image edit; `MISSING_TITLE` with no title), and with approved pages only one that has none (`NOTHING_APPROVED`). There is no set-level sign-off.

### Changed: Image edits

Was:

> While any page is stamped `approveNoteSet` and `syncBlocker` (`NOT_READY`) refuse, and the page disables both buttons with the same reason

Becomes:

> While any page is stamped `syncBlocker` (`NOT_READY`) refuses, and the page disables the upload button with the same reason

## docs/spec/external-sync.md

### Changed: Bulk upload

Was:

> - **Bulk upload** ("Last opp alle godkjente" on `/notesett`, for every member, or "Last opp til Styreportalen" in the selection bar for only the ticked sets): login in the browser if no session is stored, then the **stored bulk run** (next), then every set in the sync queue. The page offers only approved sets with no open stored check of their own

Becomes:

> - **Bulk upload** ("Last opp til Styreportalen" in the selection bar on `/notesett`, for the ticked sets): login in the browser if no session is stored, then the **stored bulk run** (next), then every set in the sync queue. The bar offers only sets that are ready (see *Note set status*) with no open stored check of their own

### Changed: Synchronization state (data model)

Was:

> and the sign-off that gates it (`approved_at`, `approved_by`).

Becomes:

> (There is no set-level sign-off: the page verdicts decide what goes up.)

## docs/spec/batch-ingestion.md

### Changed: Selecting several sets (the bar)

Was:

> It also offers **Godkjenn** (the `approveNoteSets` server action: the same rules as `approveNoteSet`, applied to every ticked set whose pipeline is done and has no open review decision; it returns how many it approved) and, for directors, **Last opp til Styreportalen**, which starts the bulk upload (below, *Bulk upload*) with only the ticked approved sets that have a title.

Becomes:

> It also offers, for directors, **Last opp til Styreportalen**, which starts the bulk upload (*Bulk upload* in external-sync) with only the ticked sets that are ready.


### Changed: The staging area (why `no-title` went)

Was:

> a set without a title cannot be approved or matched

Becomes:

> a set without a title cannot be uploaded or matched

### Changed: Moving pages between sets

Was:

> - The source loses `cover_file_id` if the cover moved, and its approval (the pages it was approved with are not all there), then `rerunNoteSetPipeline` runs its Phase 2 again with manual overrides kept.

Becomes:

> - The source loses `cover_file_id` if the cover moved, then `rerunNoteSetPipeline` runs its Phase 2 again with manual overrides kept.

### Changed: Text gather (which sets give pages)

Was:

> All but those that are approved, published, being uploaded or in analysis, and those where every page fits.

Becomes:

> All but those that are reviewed (*Klar til opplasting*), published, being uploaded or in analysis, and those where every page fits.

### Changed: The batch email

Was:

> so the email says exactly what the card will say: "Mangler stemmer: mangler Tuba, Horn 2", "Klar til godkjenning: 14 av 14 stemmer", or "Feilet".

Becomes:

> so the email says exactly what the card will say: "Mangler stemmer: mangler Tuba, Horn 2", "Til gjennomgang: 14 av 14 stemmer", or "Feilet".

Was:

> after its status: "Klar til godkjenning: 22 av 22 stemmer, 5 ukategorisert" (bold orange in the html). It does not change the subject or the counts in the opening line. The opening line counts the sets at each stage in workflow order, like the status strip ("2 mangler stemmer, 1 klar til godkjenning"), so a reader knows from the inbox whether anything needs their hands or only a sign-off.

Becomes:

> after its status: "Til gjennomgang: 22 av 22 stemmer, 5 ukategorisert" (bold orange in the html). It does not change the subject or the counts in the opening line. The opening line counts the sets at each stage in workflow order, like the status strip ("2 mangler stemmer, 1 til gjennomgang"), so a reader knows from the inbox whether anything needs their hands or only a look.

## docs/spec/processing-pipeline.md

### Changed: Score pages (a set with only a score)

Was:

> and the status is *Klar til godkjenning* with the detail "kun partitur" (`SCORE_ONLY_TEXT`)

Becomes:

> and the status is *Til gjennomgang* or *Klar til opplasting* with the detail "kun partitur" (`SCORE_ONLY_TEXT`)

### Changed: Fast requests on the web machine

Was:

> whatever needs the result later (approval, sync) checks the stamp.

Becomes:

> whatever needs the result later (the sync) checks the stamp.
