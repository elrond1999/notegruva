# Delta: Clean up storage

Parked with `proposal.md`. The quoted sentences are from 2026-12-10: check them
against the documents before using this.

## docs/use-cases.md

### Added: 7. Clean up what is in the archive (under *Workflow*, after *6. Browse the working set*)

> ### 7. Clean up what is in the archive
>
> Page images are what Notegruva stores the most of (about 4 MB a page), and
> once a set is in the archive the band finds its parts there. So Notegruva can
> clean up a set by itself some time after its last upload. The team gives an
> organization access to this (WorkOS metadata `cleanup: enabled`); its
> directors then choose under **Innstillinger → Opprydding** whether it runs and
> after how long: 30, 90, 180 or 365 days. It starts disabled, so nothing is
> deleted until a director has chosen it.
>
> Only a set whose parts are all in the archive is cleaned up: it is *Publisert*,
> and no page arrived, moved or changed since the last upload. A set where a part
> page stayed in Notegruva (not approved, held back, or with no voice) is left
> alone, since that page exists nowhere else. Covers, overview pages, older
> versions and ignored pages do not stop it, and neither does a voice the set
> never had. While cleanup is enabled, the page of a published set says when it
> will happen: "Bildene slettes 12. mars 2027. Notesettet ligger i Styreportalen."
>
> **Old scans go too.** With cleanup enabled, an older version of a page, and an
> ignored page, is deleted when nobody has touched it for the same number of days.
> This goes for every set, published or not. Until then a member can step to it
> in the lightbox and use it instead; afterwards only the page in use is left, and
> an ignored page can not be brought back. Older versions of a page marked
> *Trenger ny skann* stay until a good scan has taken its place.
>
> The *Opprydding* tab says what the choice means before the director makes it:
>
> - **Nothing stops working:** the parts stay in Styreportalen, and pages that
>   turn up later for the same piece (a voice that was missing, a lost page) can
>   still be uploaded to the same entry in Styreportalen.
> - **What happens to a cleaned-up set:** its part pages and their images are
>   deleted for good; the cover and overview pages stay; the archive entry is not
>   touched; the set still counts in the totals and the *Kostnad* tab.
> - **What happens to old scans:** older versions and ignored pages are deleted
>   for good, in all sets; the page in use is never touched.
> - **What it would reach, for each choice of days:** how many sets and pages
>   would be cleaned up on the next run, and how many old scans would be deleted
>   ("Med 90 dager: 42 notesett, 3 100 sider, og 2 400 gamle skanninger"), with
>   the list of those sets (title, when it was uploaded), and how many published
>   sets are left alone because some pages stayed in Notegruva.
> - **What it saves:** the storage cost those pages have now, per month ("sparer
>   omtrent 5 kr i måneden"), at the same list prices as the *Kostnad* tab and
>   without any markup. The tab says it is an estimate and that the saving grows
>   as more sets are published.
>
> Enabling it asks once more with the same numbers ("42 notesett ryddes opp og
> 2 400 gamle skanninger slettes innen et døgn. Det kan ikke angres.").
>
> Cleaning up deletes the set's part pages and every image of them. The cover and
> overview pages stay, since they are never uploaded. The set itself stays as a
> small record: the title, the credits, the link to the archive entry, its voices
> and the ones that were missing, how many pages it had, a fingerprint of each
> uploaded page (enough to recognize a new scan of it, not to read it), and when
> it was cleaned up. The set is gone from the home page, search, the files view
> and the set picker; its old address shows the cover, says it was cleaned up and
> links to the archive entry. It cannot be undone.
>
> It still counts. The total at the top of the home page includes it, and the
> *Kostnad* tab still lists it by name in the months it was worked on. The total
> counts pages in use, not older versions or ignored pages, so deleting old scans
> does not change it.
>
> Nothing stops working. Pages that arrive later for the same piece never join
> the cleaned-up set. They become a new set that continues the same archive entry:
> its page says "Hører til «Loch Lomond» i Styreportalen", and the check before
> the upload has that entry selected. The director confirms it or picks another
> one. Until then, and after, the set is handled as a part of the piece:
>
> - **Voices.** Voices that are in the archive already count as present and show as
>   "I Styreportalen". So a set with only Horn 2 is *Mangler stemmer* only when the
>   piece still lacks a voice, and the entry is marked *Komplett* when Horn 2 was
>   the last one.
> - **A voice the entry does not have** is added to it.
> - **A new scan of a page that is in the archive** is recognized and not uploaded
>   again. The check says how many, with **Last opp likevel** for a scan that is
>   meant to be better.
> - **A new page for an uploaded voice** (a lost page 3 of Horn 1) cannot be merged
>   into that file, since the old pages are gone. It goes up as an extra file under
>   the same voice, and the set's page says so.
> - **When Notegruva is not sure** whether a page is in the archive, and for every
>   page of a score, the check shows the page and the director decides. Uploading
>   it is the suggestion.

### Changed: 6. Browse the working set

Was:

> The home page shows all note sets as a list of compact rows,

Becomes:

> The home page shows all note sets as a list of compact rows, under a total of
> what the band has digitized ("Digitalisert med Notegruva: 214 notesett · 9 800
> sider", cleaned-up sets included, see *7. Clean up what is in the archive*),

### Changed: Data model → NoteSet

Was:

>   approvedAt, approvedBy (nullable — the human sign-off; stale once pages

Becomes:

>   cleanedUpAt (nullable: when the set's pages and images were deleted after
>       it had been in the archive for the org's chosen time; the set is then
>       only a record)
>   cleanedUpPages, cleanedUpVoices (nullable: how many pages in use and voices
>       it had, for the totals)
>   pageFingerprints (nullable: for each page it uploaded, the voice, the page
>       number and an image hash, to recognize a new scan of it)
>   continuesExternalId (nullable: the archive entry of a cleaned-up set this set
>       holds later pages for)
>   approvedAt, approvedBy (nullable — the human sign-off; stale once pages

## docs/spec/storage-and-database.md

### Changed: Blob categories

Was:

> | `raw` | The page image: an uploaded image until a worker takes it, then the cleaned page (uncut for a split page) | PNG |

Becomes:

> | `raw` | Only where it differs from `cleaned` (see *One copy of a page*): an uploaded image until a worker has cleaned it, the uncut slice of a split page, or the page from before its image was replaced | PNG |

### Added: One copy of a page (under *Storage*, after *Blob categories*)

> ### One copy of a page
>
> A page that was not split is stored once, as `cleaned`. The worker stores it
> right after orient and clean, so the page shows while OCR runs, and then deletes
> the `raw` of an uploaded image and clears `files.raw_blob_url`. Whoever asks for
> `raw` on such a page gets `cleaned`: the image route, the thumbnails and the raw
> re-run.
>
> `raw` comes back when a page's cleaned image is about to be replaced for the
> first time, by an image edit or by "OCR + Analyse": `cleaned` is first copied to
> `raw` inside the bucket, which is no image work for the `web` machine. So "OCR +
> Analyse" always starts from the first cleaned page: it drops a hand edit, and
> running it twice does not crop a page twice. When the new image is byte for byte
> the same, the copy is deleted again. A split page's slices keep both, since
> `cleaned` is trimmed.

### Changed: Original scans

Was:

> The worker replaces a page's `raw` blob with the cleaned page, and a PDF's `source` blob is a whole document, so nothing would show what came in for one page.

Becomes:

> The worker deletes an uploaded image's `raw` blob once the page is cleaned, and a PDF's `source` blob is a whole document, so nothing would show what came in for one page.

Was:

> uploaded beside orient and clean, and finished before `raw` is overwritten. A row that already has an original keeps it, because a page claimed again after a crash may read a `raw` that is already cleaned.

Becomes:

> uploaded beside orient and clean, and finished before `raw` is deleted. A row that already has an original keeps it, because a page claimed again after a crash may be read from its cleaned image.

### Added: Cleaned-up note sets (under *Storage*, after *Original scans*)

> ### Cleaned-up note sets
>
> For an org with the `cleanup` flag (*Organizations* → *Organization feature
> flags*) and cleanup enabled in its `org_cleanup_settings` row (`org_id`
> primary key, `enabled` boolean default false, `after_days` one of 30, 90,
> 180, 365, default 90, `updated_at`; no row means disabled),
> `cleanUpPublishedSets()` in `lib/note-set-cleanup.ts` cleans up every set that
> has been in the archive for `after_days`. The same selection, as
> `cleanupPreview(orgId)`, gives the tab its numbers for each of the four
> choices: the sets the next run would take (id, title, `external_ingested_at`,
> pages), the old scans it would delete (*Old scans* below), the published sets it
> skips and why, and the estimated saving. The saving is all those pages times the org's average bytes per page (its latest
> `storage_usage` bytes over its page count), priced with `S3_USD_PER_GB_MONTH`
> and `USD_NOK` from `lib/metrics/cost-prices.ts`, so it matches the *Kostnad*
> tab. Blob sizes per page are not stored, so it is an estimate. Only directors change the row, on
> *Innstillinger* → *Opprydding*, which only orgs with the flag see:
>
> - **Which sets:** `cleaned_up_at` is null, `external_ingest_status = 'done'`,
>   `external_ingested_at` is more than `after_days` ago, the derived status is
>   *Publisert* (every part it has went up; a voice it never had may still be
>   missing), no file has `updated_at` or `created_at` after
>   `external_ingested_at`, every part page in use went up, and the set is not in
>   review, not a candidate of a set in review, and not uploading. "Went up" means
>   that each part's recorded `fingerprint` matches the pages it holds now (older
>   uploads recorded no page count), or that its pages were skipped as already in
>   the archive. A part recorded as `kept` for another reason, a trimmed part and a
>   page with no voice leave the set alone. Covers, overview pages, older versions
>   and ignored pages do not count.
> - **What goes:** every page except the cover and overview pages in use: its
>   `raw`, `raw-preview`, `cleaned`, `preview` and `original` blobs, its `files` row
>   and its file stage runs. A `source` blob goes when no file outside the set
>   references it. The file stage runs of the pages that stay go too, since they
>   hold OCR text. `stage_timings` stay, so cost per org and per month is unchanged.
> - **What stays:** the `note_sets` row, with `cleaned_up_at`, `cleaned_up_pages`
>   and `cleaned_up_voices` set, and the cover and overview pages. Title, credits,
>   `ingest_title`, `cover_file_id`, `external_id`, `external_url`,
>   `external_parts`, `external_entry_created`, `voice_summary` and
>   `expected_instruments` stay as they are.
> - **Page fingerprints:** `note_sets.page_fingerprints` is filled before the rows
>   go. For each uploaded page it holds the voice slot (name, key, voice number,
>   clef), the printed page number when known, whether the page is a part's first
>   page, the dHash from the extract run, and whether it is a score page. It is
>   about 100 bytes a page and holds no OCR text.
> - **Order:** blobs first, then rows in one transaction. A crash in between
>   leaves rows whose blobs are gone; the next run finds the set again and
>   finishes it (deleting a missing blob is not an error).
>
> **Old scans.** The same run, for the same orgs and with the same `after_days`,
> deletes old scans in every set, published or not:
>
> - **Which pages:** an older version (`duplicate_of_id`) or an ignored page
>   (`ignored_at`) whose row has not changed (`updated_at`) for `after_days`. A
>   re-run of the analysis updates the row, so the wait starts again. Left alone:
>   older versions of a page marked *Trenger ny skann*, pages of a set that is
>   being processed, queued or uploading, and a page that a page which stays is
>   linked to as its version.
> - **What goes:** the whole page, as when a member deletes it: its blobs, a
>   `source` blob no other page uses, its file stage runs and its row. Such a page
>   counts in no voice, status or upload, so nothing else about the set changes,
>   and no sign-off goes stale.
>
> Every list that reads `note_sets`, or the `files` of a set, leaves out sets with
> `cleaned_up_at`. The exceptions:
>
> - the home page total (`countDigitized`: pages in use plus `cleaned_up_pages`)
>   and the cost reports;
> - matching later pages to the entry they continue (*Batch ingestion* → *Pages for
>   a cleaned-up set*);
> - `syncedEntries` in `lib/external/sync-check.ts`, so the check before a first
>   upload still knows the entry when the portal's list is not read in full;
> - `loadUsualVoices`, which also counts the voices in `page_fingerprints`, so
>   "Andre stemmer" does not lose voices as sets are cleaned up.
>
> `/notesett/<id>` for a cleaned-up set renders a short page: title, cover,
> "Ryddet opp <date>", and the archive link.

## docs/spec/batch-ingestion.md

### Changed: The sweep

Was:

> The same tick also runs `sweepUnfinished` (stuck pages, dead Phase 2 runs and lost pokes in any set, see *Deploys and shutdown*) and deletes expired originals (see *Storage* → *Original scans*).

Becomes:

> The same tick also runs `sweepUnfinished` (stuck pages, dead Phase 2 runs and lost pokes in any set, see *Deploys and shutdown*), deletes expired originals (see *Storage* → *Original scans*), and at most once a day per machine cleans up published sets and deletes old scans (see *Storage* → *Cleaned-up note sets*).

### Changed: `matchExistingSet`

Was:

> A group is compared with every note set in the org that is not still being ingested:

Becomes:

> A group is compared with every note set in the org that is not still being ingested and not cleaned up (for those, see *Pages for a cleaned-up set*):

### Added: Pages for a cleaned-up set (under *After analysis*)

> ### Pages for a cleaned-up set
>
> A cleaned-up set (*Storage* → *Cleaned-up note sets*) never gets pages, and is
> never a candidate in "Trenger tilsyn", "Hører til…" or the staging area:
> `loadExistingSets` and `checkForDuplicateSet` leave it out of the sets they match
> against, so an unattended merge cannot pick it either. When no other set matches,
> the group is matched against the cleaned-up sets with the same
> `matchExistingSet`. Cleaned-up sets with the same `external_id` count as one
> piece. With a `match`, or a `similar` with `sameTitle` and one candidate, the new
> set gets that entry's id in `note_sets.continues_external_id`. It is made as a
> normal new set, with no review. Several possible pieces, or only a near title,
> give no link: the check before the upload then offers the entries by title, as
> for any first upload.
>
> `checkForDuplicateSet` works the link out again once analysis has named the set,
> since its title is better. The director has the last word: the link follows the
> entry picked at the first upload, and is cleared when that is another entry or a
> new one.
>
> The voice check (`voice_summary`) of a set with a link counts the voices in the
> `page_fingerprints` of the cleaned-up sets of that entry as found, and uses their
> `expected_instruments` when the set has no overview page of its own. Those voices
> are never reported as short: their pages cannot be compared any more.

## docs/spec/note-set-status.md

### Changed: Image edits

Was:

> "Rediger bilde" (rotate, crop) replaces the page's cleaned and preview images, stamps `files.image_edited_at`, and does nothing else.

Becomes:

> "Rediger bilde" (rotate, crop) replaces the page's cleaned and preview images, stamps `files.image_edited_at`, and does nothing else. The first time, the cleaned image is copied to `raw` inside the bucket before it is replaced (see *Storage* → *One copy of a page*).

## docs/spec/processing-pipeline.md

### Changed: Re-run entry points

Was:

> A worker that claims such a page runs orient → clean → extract from the stored raw scan (`processAndStore`, the old route's path), not the pre-cleaned path its cleaned image would otherwise give it,

Becomes:

> A worker that claims such a page runs orient → clean → extract from the stored `raw` image, or from `cleaned` when the page has only that (*Storage* → *One copy of a page*), with `processAndStore`, the old route's path, not the pre-cleaned path its cleaned image would otherwise give it,

## docs/spec/organizations.md

### Added: the `cleanup` flag (under *Organization feature flags*, after the paragraph on `ORG_FEATURES`)

> `cleanup` gives the org access to cleaning up published sets and old scans
> (*Storage* → *Cleaned-up note sets*): the *Opprydding* tab appears for its directors. The
> flag alone deletes nothing; the org's own setting decides whether and when it
> runs. Removing the flag stops cleanup and keeps the setting.

## docs/spec/external-sync.md

### Changed: The sink abstraction (the re-sync paragraph)

Add after the sentence on voices the entry already has:

> **Pages for a cleaned-up set.** For a set with `continues_external_id`, the
> check puts that entry first in `matches` and selects it. When the set uploads
> into an entry that cleaned-up sets uploaded to (same `external_id`), each part is
> first compared with their `page_fingerprints`, before the rule for a voice the
> entry already has:
>
> - **Surely in the archive:** the same voice slot, the same known page number (a
>   part's first page counts as page 1) and at most 13 dHash bits apart. The page
>   is left out. A part with no page left is recorded as in the archive, and
>   nothing is uploaded.
> - **Not sure:** the same voice slot and at most 15 bits apart, but a page number
>   is missing on one side or the distance is 14 or 15; and every score page when
>   the entry has our score. The check lists these pages and the director decides,
>   with "upload" selected. A bulk upload does not ask: it uploads them.
> - **New:** everything else, also a page with another page number.
>
> What is left of a part whose voice a cleaned-up set uploaded cannot replace the
> old file, since it would have fewer pages. `notefil-plan.ts` plans it as `extra`:
> a new notefil tagged with the same voice and named "<voice> (tillegg)", and the
> old file stays. The check lists it as an extra file, not as a new voice, and the
> set's page says so ("Horn 1: lagt til som ekstra fil, siden de første sidene er
> ryddet opp"). A voice the entry has from anywhere else (typed in by hand, another
> set that still exists) keeps today's rule.
>
> The new set takes `external_entry_created` from the cleaned-up sets, so `Komplett`
> follows its voice check as on any entry Notegruva made. That check counts the
> archived voices, so the flag becomes "Ja" when the last missing voice arrives.
