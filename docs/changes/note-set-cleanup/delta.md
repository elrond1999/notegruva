# Delta: Clean up note sets that are in the archive

## docs/use-cases.md

### Added: 7. Clean up what is in the archive (under *Workflow*, after *6. Browse the working set*)

> ### 7. Clean up what is in the archive
>
> Page images are what Notegruva stores the most of (about 6.8 MB a page), and
> once a set is in the archive the band finds its parts there. So Notegruva can
> clean up a set by itself some time after its last upload. The team gives an
> organization access to this (WorkOS metadata `cleanup: enabled`); its
> directors then choose under **Innstillinger → Opprydding** whether it runs and
> after how long: 30, 90, 180 or 365 days. It starts disabled, so nothing is
> deleted until a director has chosen it.
>
> Only a set that is fully in the archive is cleaned up: it is *Publisert*, and
> no page arrived, moved or changed since the last upload. A set where some pages
> stayed in Notegruva (not approved, held back, or with no voice) is left alone,
> since those pages exist nowhere else. While cleanup is enabled, the page of a
> published set says when it will happen: "Bildene slettes 12. mars 2027.
> Notesettet ligger i Styreportalen."
>
> The *Opprydding* tab says what the choice means before the director makes it:
>
> - **Nothing stops working:** the parts stay in Styreportalen, and pages that
>   turn up later for the same piece (a voice that was missing, a lost page) can
>   still be uploaded to the same entry in Styreportalen.
> - **What happens to a cleaned-up set:** its pages and images are deleted for
>   good; it can no longer be opened in Notegruva; the archive entry is not
>   touched; the set still counts in the totals and the *Kostnad* tab.
> - **What it would reach, for each choice of days:** how many sets and pages
>   would be cleaned up on the next run ("Med 90 dager: 42 notesett, 3 100
>   sider"), with the list of those sets (title, when it was uploaded), and how
>   many published sets are left alone because some pages stayed in Notegruva.
> - **What it saves:** the storage cost those sets have now, per month ("sparer
>   omtrent 25 kr i måneden"), at the same list prices as the *Kostnad* tab and
>   without any markup. The tab says it is an estimate and that the saving grows
>   as more sets are published.
>
> Enabling it asks once more with the same numbers ("42 notesett ryddes opp
> innen et døgn. Det kan ikke angres.").
>
> Cleaning up deletes the set's pages and every image of them. What stays is a
> small record: the title, the credits, the link to the archive entry, how many
> pages and voices the set had, and when it was cleaned up. The set is gone from
> the home page, search, the files view and the set picker; its old address says
> it was cleaned up and links to the archive entry. It cannot be undone.
>
> It still counts. The total at the top of the home page includes it, and the
> *Kostnad* tab still lists it by name in the months it was worked on.
>
> Nothing stops working. Pages that arrive later for the same piece never join
> the cleaned-up set: they become a new set, and its upload finds the existing
> archive entry the usual way. A voice the entry does not have yet is added. A
> page for a voice the cleaned-up set already uploaded (a lost page 3 of Horn 1)
> cannot be merged into that file any more, since the old pages are gone, so it
> goes up as an extra file under the same voice, named "Horn 1 (tillegg)", and
> the set's page says so.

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
>   cleanedUpPages, cleanedUpVoices (nullable: how many it had, for the totals)
>   approvedAt, approvedBy (nullable — the human sign-off; stale once pages

## docs/spec/storage-and-database.md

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
> pages), the published sets it skips and why, and the estimated saving. The
> saving is the sets' pages times the org's average bytes per page (its latest
> `storage_usage` bytes over its page count), priced with `S3_USD_PER_GB_MONTH`
> and `USD_NOK` from `lib/metrics/cost-prices.ts`, so it matches the *Kostnad*
> tab. Blob sizes per page are not stored, so it is an estimate. Only directors change the row, on
> *Innstillinger* → *Opprydding*, which only orgs with the flag see:
>
> - **Which sets:** `cleaned_up_at` is null, `external_ingest_status = 'done'`,
>   `external_ingested_at` is more than `after_days` ago, the derived status is
>   *Publisert* (the archive has every voice), no file has `updated_at` or
>   `created_at` after `external_ingested_at`, every page went up (no page
>   without a voice, none left out as unapproved, none held back), and the set is
>   not in review or uploading.
> - **What goes:** each file's `raw`, `raw-preview`, `cleaned`, `preview` and
>   `original` blobs, a `source` blob that no file outside the set references,
>   then the `files` rows and their file stage runs. `stage_timings` stay, so
>   cost per org and per month is unchanged.
> - **What stays:** the `note_sets` row, with `cleaned_up_at`,
>   `cleaned_up_pages` and `cleaned_up_voices` set and `cover_file_id` cleared.
>   Title, credits, `external_id`, `external_url` and `external_parts` stay.
> - **Order:** blobs first, then rows in one transaction. A crash in between
>   leaves rows whose blobs are gone; the next run finds the set again and
>   finishes it (deleting a missing blob is not an error).
>
> Every list that reads `note_sets` filters `cleaned_up_at is null`, except the
> home page total (`countDigitized`) and the cost reports. `/notesett/<id>` for a
> cleaned-up set renders a short page: title, "Ryddet opp <date>", and the
> archive link.

## docs/spec/batch-ingestion.md

### Changed: The sweep

Was:

> The same tick also runs `sweepUnfinished` (stuck pages, dead Phase 2 runs and lost pokes in any set, see *Deploys and shutdown*) and deletes expired originals (see *Storage* → *Original scans*).

Becomes:

> The same tick also runs `sweepUnfinished` (stuck pages, dead Phase 2 runs and lost pokes in any set, see *Deploys and shutdown*), deletes expired originals (see *Storage* → *Original scans*), and at most once a day per machine cleans up published sets (see *Storage* → *Cleaned-up note sets*).

### Changed: `matchExistingSet`

Was:

> A group is compared with every note set in the org that is not still being ingested:

Becomes:

> A group is compared with every note set in the org that is not still being ingested and not cleaned up (a cleaned-up set has no pages to add to, so later pages for the piece become a new set):

## docs/spec/organizations.md

### Added: the `cleanup` flag (under *Organization feature flags*, after the paragraph on `ORG_FEATURES`)

> `cleanup` gives the org access to cleaning up published sets (*Storage* →
> *Cleaned-up note sets*): the *Opprydding* tab appears for its directors. The
> flag alone deletes nothing; the org's own setting decides whether and when it
> runs. Removing the flag stops cleanup and keeps the setting.

## docs/spec/external-sync.md

### Changed: The sink abstraction (the re-sync paragraph)

Add after the sentence on voices the entry already has:

> **A voice from a cleaned-up set.** When a set uploads into an entry that a
> cleaned-up set uploaded to (same `external_id`), and a part's voice is in that
> set's `external_parts`, the part cannot replace the old file (its pages are
> gone, so it would have fewer pages). `notefil-plan.ts` plans it as `extra`
> instead: the part is uploaded as a new notefil tagged with the same voice and
> named "<voice> (tillegg)", and the old file stays. The set's page lists it
> ("Horn 1: lagt til som ekstra fil, siden de første sidene er ryddet opp"). A
> voice the entry has from anywhere else (typed in by hand, another set that
> still exists) keeps today's rule.
