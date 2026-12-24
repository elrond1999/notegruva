# Storage and database

Part of the technical specification. The index is `docs/spec.md`.

## Storage

### Blob storage abstraction

The `BlobStorage` interface (`apps/web/src/lib/storage/types.ts`) provides:

- `upload(fileId, category, buffer)` → URL string
- `read(fileId, category)` → Buffer
- `getUrl(fileId, category)` → URL without uploading
- `deleteByUrls(urls)` → delete specific blobs
- `serve(url)` → HTTP Response (redirect to a signed link for S3, stream for local)
- `signedUrl(url, version)` → a link a browser may load for a limited time (S3 only; local storage has none, and callers use the image route)

### Blob categories

Each page produces several blobs (keyed by file id), plus one shared per-upload `source` blob for PDFs (keyed by `sourceId`):

| Category | Content | Format |
|----------|---------|--------|
| `raw` | The page image: an uploaded image until a worker takes it, then the cleaned page (uncut for a split page) | PNG |
| `original` | The page as it came in, before cleanup, for 7 days (see *Original scans*) | As received, TIFF converted to PNG |
| `email-hold` | One attachment from an unapproved sender's email, parked for approval (see *Email ingestion*) | opaque (`.bin`) |
| `raw-preview` | Small preview of the raw scan | WebP, 600px width |
| `cleaned` | Processed image after orient + clean | PNG |
| `preview` | Small preview of the cleaned image | WebP |
| `display` | The cleaned image at screen size, for the lightbox: at most 1,600 px wide, never enlarged. Made with the preview, recorded in `files.display_blob_url`. A page without one shows `cleaned` | WebP, quality 85 |
| `bars` | The bar facts the OMR service read from the page (see *Batch ingestion* → *Matching by music*). A reduced copy of the notes: never printed by tooling | JSON |
| `source` | The original uploaded PDF, stored once and shared by all its page rows (source-PDF fan-out) | PDF |
| `download` | Temporary PDF or ZIP under a random key independent of the job ID. Swept by the gateway after 15 minutes. | opaque (`.bin`) |

### Original scans

The worker replaces a page's `raw` blob with the cleaned page, and a PDF's `source` blob is a whole document, so nothing would show what came in for one page. To let someone check cleanup on any channel, `preparePageAndStore` keeps the page image it was given (`lib/original-scan.ts`):

- **What:** the image going into orient and clean: the rendered page for a PDF, the file itself for an image. A TIFF becomes a PNG, since most browsers cannot draw one. A split page's slices each get their own copy of the whole page, so deleting one row never takes another's original.
- **Which pages:** every page a worker prepares, from any channel: browser upload, SFTP or email, in any plan including demo orgs.
- **When:** uploaded beside orient and clean, and finished before `raw` is overwritten. A row that already has an original keeps it, because a page claimed again after a crash may read a `raw` that is already cleaned. A failed upload is a warning, never a failed page.
- **How long:** 7 days (`ORIGINAL_KEEP_MS`), recorded in `files.original_expires_at`. The image route (`/api/files/[id]/image?variant=original`, gated to the org like the other variants) answers 404 past that date, whether or not the blob is gone yet. The gateway's tick (*Batch ingestion* → *The sweep*) deletes old blobs with `deleteOlderThan`, at most once an hour per machine, since it lists the whole category. Deleting a page or note set deletes its originals at once.

The lightbox's more-actions menu offers "Vis original" to any member while `hasOriginal` is true on the page.

### S3 provider (production)

- Bucket with configurable region and path prefix.
- The bucket is private: *Block public access* is on and there is no public-read policy, so an object's address alone opens nothing. The notes are licensed; a page must never be readable without a login.
- Object addresses: `https://<bucket>.s3.<region>.amazonaws.com/<prefix>/<category>/<fileId>.<ext>`. The `files.*_blob_url` columns store them as keys, not as links a browser may use.
- Reads via `GetObjectCommand` (with 30s timeout), writes via `PutObjectCommand`, both with the app's credentials. Operator scripts and diagnose tools that read a page by its address use the same reader (`readBlobUrl`), never a plain fetch.
- `signedUrl()` presigns a `GetObject` for the 12-hour window the current time falls in, valid for 24 hours, with the version token signed in. `serve()` returns a 302 redirect to it.

### Local provider (development)

- Stores blobs in `LOCAL_BLOB_DIR` (default: `data/blobs`) organized by category subdirectory.
- URLs use `local:///` scheme: `local:///<category>/<fileId>.<ext>`.
- `serve()` reads the file and streams it in the response body.

### Storage mode selection

Each note set has a `storageMode` column (`local` or `remote`). Defaults to `DEFAULT_STORAGE_MODE` env var (default: `remote`). Allows development note sets to use local storage while production uses S3.

## Database

### Technology

PostgreSQL, accessed via Drizzle ORM over **node-postgres** (a bounded `pg.Pool` of `DB_POOL_MAX` sockets per machine). The app has no host-specific code. Production runs on PlanetScale Postgres (since 2026-11-16, before that Neon), billed through Cloudflare: the `notegruva` database and role in a cluster shared with the owner's other projects, `eu-central-1`. The role has rights only in its own database; see `docs/plans/planetscale-migration.md`. Because everything goes through PgBouncer in transaction mode, locks must be transaction-scoped (`pg_advisory_xact_lock`, never a session `pg_advisory_lock`) and queries must not rely on session state. `DATABASE_URL` must use the pooler so the worker fleet's connections stay bounded; see *Web app* runtime notes and `db/index.ts`. PlanetScale bills a flat daily fee whether the database is used or not, so timers no longer cost database money (on Neon they did; see *Batch ingestion* → *The sweep* → *Backing off when idle*, which still saves waking the web app). The `files` table also carries the pull queue's `claimed_at` column + `files_claim_idx` partial index, and the source-PDF fan-out's `source_id` + `source_page_number` columns (a page row that's not yet rendered references its page of the shared `source` blob) — see *Ingestion: pull queue & autoscale*.

### Schema

Core tables: `note_sets`, `files`, `stage_runs`. See `docs/use-cases.md` for the full data model. The schema is defined in `apps/web/src/db/schema.ts`.

`note_exports` (0041) records a short-lived request for a set and organization. It holds the format, optional part, selection hash, status, output blob ID and expiry. Workers claim pending rows with `SKIP LOCKED`. Download access ends 15 minutes after enqueueing, even if the storage sweep has yet to run.

The email ingestion channel adds `org_inboxes` (one inbound address per org), `email_deliveries` (the log of every inbound message, incl. its held-attachment state and any share links found in the body), and `org_allowed_senders` (addresses approved beyond WorkOS membership). Like `stage_timings`, `email_deliveries` carries **no foreign keys** — see *Email ingestion*, *The delivery log*.

Batch ingestion adds `ingest_batches` (one row per session: channel, quiet time, title hint, the sets it produced, notification state), `ingest_batch_documents` (each uploaded file and the first `sort_order` it landed at), and on `note_sets`: `ingest_batch_id`, `ingest_title` (the OCR title grouping matched on), `review_reason` / `review_candidates` (the "Trenger tilsyn" state), `pages_added_at` and `duplicate_checked_at` (see *After analysis*). SFTP adds `sftp_accounts` (one write-only login per org). Demo orgs add `org_usage` (note sets ever made per org; see *Demo orgs*). See *Batch ingestion* and *SFTP ingestion*. The note set status adds `voice_summary` on `note_sets`; see *Note set status*. (`approved_at` and `approved_by` are still in the table but no code reads them; they are dropped in a later release.) Rescans add `rescan_requested_at` and `rescan_requested_by` on `files`; see *Note set status* → *Rescans*. Page review adds `page_approved_at` and `page_approved_by` on `files`; see *Note set status* → *Page review*. Taking a page off its voice adds `voice_unassigned_at` on `files`; see *Processing pipeline* → *Dedupe*. The hand-over to a new scan adds `handed_over_to_id` on `files`; see the same section. The pencil measure adds `pencil_marks` on `files` (pixels of pencil strokes on the raw page, null until measured); see *Processing pipeline* → *Dedupe*.

Splitting two editions of one song adds **`note_sets.edition_of_note_set_id`** (nullable, `ON DELETE SET NULL`): the set this edition was split from (*Two editions of one song* in `batch-ingestion.md`).

Matching by music adds two tables (*Batch ingestion* → *Matching by music*):

- **`omr_jobs`** (`file_id` primary key with `ON DELETE CASCADE`, `batch_id`, `status` `pending` / `claimed` / `done` / `failed`, `claimed_at`, `attempts`, `error`, `scored_at`, `created_at`): the pages waiting to be read, and the ones that were. A claim older than 5 minutes is given out again, three times at most (`attempts`). `error` is the kind of a failure. `scored_at` says the page's batch has had its verdicts, so the sweep does not make them again.
- **`music_matches`** (`file_id` primary key and `note_set_id`, both with `ON DELETE CASCADE`, `org_id`, `score`, `next_note_set_id` with `ON DELETE SET NULL`, `next_score`, `placed_at`, `created_at`; one row per page): the set a page's music matched, the next best one, and when the match placed the page (null for a suggestion).
- **`note_sets.music_reference`** (jsonb, null until picked): the file ids of the set's music reference, or an empty list when no two of its voices matched. Ids only, never what was read. **`note_sets.music_reference_step`** (text, null when nothing waits) is `pick` or `compare`: what the sweep has left to do for it.

Gathering pages by a line of text adds **`page_gathers`** (`id`, `org_id`, `note_set_id` with `ON DELETE CASCADE`, `texts`, `pages` as a list of `{ fileId, fromNoteSetId }` where null means unsorted, `created_at`, `undone_at`): what **Angre** needs to put the pages back. It does not say who did it. Its rows are deleted with the org's other data.

A separate `stage_timings` table holds the pipeline's performance telemetry (see *Pipeline timing & telemetry* below). It is deliberately kept apart from the valuable data and carries **no foreign keys** — it is append-only diagnostic exhaust that must survive note-set/file deletion and never slow the hot path with referential checks. `note_set_id` / `file_id` are loose references for grouping; indexes cover `stage`, `note_set_id`, and `recorded_at`.

### Manual action log

`manual_actions` holds one row for everything a member does by hand to a note set or its pages: every edit, move, merge, split, verdict, delete and re-run. The goal is to learn from it. Read in bulk, it shows what people keep doing that the pipeline could do for them. Nothing reads it at runtime and nothing is changed automatically from it: it is an archive for a later, periodic analysis.

Each row has:

- `action`: a dotted name from `MANUAL_ACTIONS` in `lib/manual-actions.ts` (`page.voice.set`, `set.metadata.edit`, `set.merge`, ...). `set.*` is about the whole set, `page.*` / `pages.*` about the pages in `file_ids`, `voice.*` about one voice.
- `before`: the set and the named pages as they were right before the action, with who had set each value (`auto` or `manual`).
- `after`: what the member chose (the action's input and outcome).
- `machine`: what the pipeline had read at that moment. For an action on pages: the latest analysis' answer for each named page and the page's top OCR lines. For an action on the whole set: the analysis' answer for the set (title, credits, source), without its page list. It is copied into the row because a re-run overwrites the analysis and a delete removes it.
- `org_id`, `note_set_id`, `created_at`.

A row says what was done, never who did it: no email, no user id and no hash of one, in any column (the owner's decision for the data processing agreement, 2026-11-12). The before and after values and the OCR text are kept.

A server action calls `observe` before it changes anything and `recordManualAction` once the change is in. A refused or failed action writes nothing. Neither call throws: a log failure is a warning (area `manual-actions`) and never costs the member their edit. At most 50 pages are copied in full per row; `file_ids` always lists them all. For a move or a merge `note_set_id` is the set the pages left; for pages placed from the unsorted area it is the set they went to.

The table is append-only and has no foreign keys, like `voice_name_corrections`, so a row outlives its set and pages. `voice_name_corrections` stays as it is: voice renames, merges and "Ny stemme" write to both. Feedback (UC-9) is logged as sent, without its text.

`src/test/manual-action-coverage.test.ts` fails when a server action in the action files records nothing and is not listed there with a reason, so a new action cannot be left out by mistake.

**Analysis (planned, not built).** A script groups the rows into patterns ("the machine said X, the member changed it to Y") and counts, per pattern, how often it was seen, in how many sets, how often the same machine answer was left alone, and how often the action was undone later. A pattern is put forward as "can be automated" only when it was seen at least 5 times, in at least 3 note sets, in at least 90% of the cases where the same situation came up, and never undone. The log holds no member identity, so "by at least 2 people" cannot be counted and is not part of the bar. Patterns below that bar are listed as "watching". Every fix is still a normal code change, proven with a replay on the real cases.

### Migration strategy

Drizzle Kit generates SQL migration files for reference, but they are **not** executed at runtime. Instead, `apps/web/src/instrumentation.ts` runs idempotent `IF NOT EXISTS` SQL on every app startup. This is the **only** migration mechanism that runs automatically. Every schema change must have a corresponding idempotent block in `instrumentation.ts`.

### Key design decisions

- **nanoid primary keys** — not auto-increment. Generated at insert time, safe for distributed/concurrent creation.
- **JSON columns** for flexible structured data: `cleanAnalysis`, `metadata`, `expectedInstruments`, `assignedInstrument`, stage run `result`.
- **Enum columns** for status fields — enforced at the database level via `pgEnum`.
- **Self-referential duplicate tracking** — `files.duplicateOfId` points to the canonical file. Soft-delete via `ignoredAt` timestamp.
- **Manual override preservation** — `pageCategorySource` and `assignedInstrumentSource` columns distinguish `auto` from `manual` assignments. The analyze stage skips files with `manual` source.
- **A manual category can rule out a voice**: when a person set a page's category to something other than `instrument`, analysis stores no voice on it, and `voiceUnassignedAt` says when a person took a page off its voice (see *Dedupe* and *Expected instruments*).

### Notestudio
Hybrid orders require the staging AI gate and explicit confirmation. The reader sends the selected scans and event positions with store disabled. Only validated markings can be applied to existing note events. The original revision remains intact.

Notestudio serves local sound samples and interprets instrument labels and MusicXML percussion assignments during playback without changing the stored notes.

Correction batches lock the set and check the previous approval before storing new manual MusicXML versions atomically. Page subsets preserve source order and the worker verifies the full assignment. Repeated overfull homr percussion bars with one unambiguous duration candidate are repaired on the working copy for review. Leading expanded homr rests may be shortened on composition when the excess matches both repeat anchors of at least three parts and a strict majority. The order review flags parts with extra sheets.

An explicit MusicXML transposition takes precedence. Missing shifts can be inferred on open from instrument metadata and compatible key signatures. Mixer offsets are session only. New AI readings resolve unmarked pitches against the key and measure accidentals. Harmony checks run locally.

The player and voice list stay mounted while switching views. Studio title changes use the existing metadata action, organization and sync checks, and edit history. A nonempty manual title sets `note_sets.title_manual`. Clearing the title on the set releases that protection. Analysis checks the flag at write time. Previous corrections are marked when the latest recorded title edit in the same organization still matches the stored title. For obviously corrupt automatic titles, the set list, detail view and studio can display one unambiguous source filename without page suffixes. This display fallback never writes on read.

Expression and layout edits use MusicXML in the working copy and follow the normal revision workflow. Layout preferences and derived beams are local display choices. Corrections do not start a reading.

A `studio_versions` row belongs to a note set. Its voice key is the same instrument identity as the archive, `score` for the conductor score or a generated key for a separate imported part. An order stores the ordered cleaned-page IDs. The queue claims each version with a row lock, records page progress and token usage, and stores one MusicXML document on completion. The library loads metadata and fetches a selected version only within the active organization. One version per voice can be approved. A new reading, correction or import creates another version. Deleting the set cascades to the versions. PDF exports are created in the browser.

The server fingerprints cleaned page bytes, reader settings, instructions and voice context. Within a set and voice, completed OpenAI readings can supply unchanged pages. Private version details retain page fingerprints, page results for multi-page parts and usage. The quote binds the paid selection to the page plan. A changed scan or missing cached result cannot trigger extra paid work. Checks use the reference count as a hint and keep the actual count.
