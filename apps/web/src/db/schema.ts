import {
  type AnyPgColumn, bigint, doublePrecision, pgTable, text, integer, timestamp, jsonb, pgEnum, primaryKey, boolean, index } from "drizzle-orm/pg-core"
import { relations } from "drizzle-orm"
import type { TypedField } from "@/lib/typed-metadata"

export const fileStatusEnum = pgEnum("file_status", ["pending", "processing", "done", "failed"])

export const stageStatusEnum = pgEnum("stage_status", [
  "blocked",
  "pending",
  "processing",
  "done",
  "failed",
])

export const noteSetPipelineStatusEnum = pgEnum("note_set_pipeline_status", [
  "file_processing",
  "deduping",
  "analyzing",
  "storing",
  "done",
  "failed",
])

export const storageModeEnum = pgEnum("storage_mode", ["local", "remote"])

/** `overview` is an instrument list, `score` a page of the full score. */
export const pageCategoryEnum = pgEnum("page_category", ["overview", "instrument", "cover", "score"])

export const assignmentSourceEnum = pgEnum("assignment_source", ["auto", "manual"])

// `queued`: the director confirmed the upload and it waits for the server's
// sync queue (lib/external/sync-queue.ts); `running`: a server is on it.
export const externalIngestStatusEnum = pgEnum("external_ingest_status", [
  "idle",
  "queued",
  "running",
  "failed",
  "done",
])

/** Outcome of one inbound email delivery to an org's ingestion address. Every
 *  non-`accepted` value is a rejection the sender was bounced for; the row is
 *  what makes that visible to the director instead of the mail vanishing. */
export const emailDeliveryStatusEnum = pgEnum("email_delivery_status", [
  "accepted",
  "rejected_unknown_address",
  "rejected_sender",
  "rejected_no_attachments",
  // The notes were sent, but as a link to the sender's cloud instead of as
  // attachments — the provider swapped them out for being too large. Separate
  // from `rejected_no_attachments` because the advice is different: there is
  // nothing to re-attach, the files have to come another way.
  "rejected_share_link",
  "failed",
])

export const ingestBatchStatusEnum = pgEnum("ingest_batch_status", ["open", "closed", "grouped"])

export type MusicReferenceStep = "pick" | "compare"

export const noteSets = pgTable("note_sets", {
  id: text("id").primaryKey(),
  // WorkOS organization the set belongs to, stamped at creation from the
  // signed-in session (see lib/auth.ts getOrgId). Always set — note sets are
  // org-scoped and every read/write filters by it (see lib/note-set-access.ts).
  orgId: text("org_id").notNull(),
  title: text("title"),
  titleManual: boolean("title_manual").notNull().default(false),
  composer: text("composer").array(),
  lyricist: text("lyricist").array(),
  arranger: text("arranger").array(),
  recordingArtist: text("recording_artist").array(),
  // Which of the title and credits above a member typed (lib/typed-metadata.ts).
  // A re-analysis leaves those alone. Null until someone edits one.
  typedFields: jsonb("typed_fields").$type<TypedField[]>(),
  metadata: jsonb("metadata"),
  expectedInstruments: jsonb("expected_instruments"),
  coverFileId: text("cover_file_id"),
  pipelineStatus: noteSetPipelineStatusEnum("pipeline_status").notNull().default("file_processing"),
  // When the set last got a finished analysis (lib/set-draft.ts). From then on
  // it has a result that can be reviewed, also while it is analyzed again:
  // `pipeline_status` says only what is happening to it now. Null until its
  // first analysis is done.
  analyzedAt: timestamp("analyzed_at", { withTimezone: true }),
  storageMode: storageModeEnum("storage_mode").notNull().default("remote"),
  // Stop the run that is active. Stands until the next run starts, so on a set
  // that waits for its analysis it says when that was asked for
  // (lib/waiting-sets.ts).
  abortRequested: timestamp("abort_requested", { withTimezone: true }),
  // Client-driven "uploads in flight" gate: while this holds a future
  // timestamp the note-set pipeline (Phase 2) defers, so it can't fire on a
  // partial set mid-batch. The client heartbeats it while uploads are in
  // flight and clears it when done; it auto-expires if the client goes away.
  // See note-set-ready.ts and /api/ingest/uploading.
  uploadingUntil: timestamp("uploading_until", { withTimezone: true }),
  externalId: text("external_id"),
  externalUrl: text("external_url"),
  // Whether Notegruva made the entry at `external_id` (true) or the set went
  // into one the band already had (false). Only our own entries get `Komplett`
  // set to "Nei" by a sync (lib/external/styreportalen/complete-flag.ts). Null:
  // linked before this was recorded.
  externalEntryCreated: boolean("external_entry_created"),
  externalIngestedAt: timestamp("external_ingested_at", { withTimezone: true }),
  externalIngestStatus: externalIngestStatusEnum("external_ingest_status").notNull().default("idle"),
  externalIngestError: jsonb("external_ingest_error"),
  // Parts the last successful sync left out (`IngestWarning[]`, lib/external/
  // types.ts): voices the band's portal lacks and that were not created.
  // Null when the sync took everything.
  externalIngestWarnings: jsonb("external_ingest_warnings"),
  // What earlier syncs put in the remote entry (`ExternalPart[]`, lib/external/
  // types.ts): one row per notefil with its voice, portal file id and a
  // fingerprint of its pages. The next sync uploads only parts that are new
  // or whose fingerprint changed. Null until the first sync uploads a part.
  externalParts: jsonb("external_parts"),
  // The upload the director confirmed (`SyncRequest`, lib/external/
  // sync-queue.ts): voices to create, the entry to add to, the set whose entry
  // it follows. Read by the server that runs the queued sync.
  externalSyncRequest: jsonb("external_sync_request"),
  // The check before an upload (`SyncCheck`, app/_components/
  // sync-check-model.ts): running, waiting for the director's answer, or how
  // it ended. Stored so the answer can be given from any page. Null when no
  // check is open; cleared when the upload is queued or cancelled.
  externalSyncCheck: jsonb("external_sync_check"),
  // When the set joined the sync queue. The queue runs an org's sets oldest
  // first, so a bulk upload goes in the order the director saw.
  externalIngestQueuedAt: timestamp("external_ingest_queued_at", { withTimezone: true }),
  // The run that owns a `running` sync, and its last sign of life. A run
  // whose heartbeat is old died with its machine; the queue takes it again.
  externalIngestRunId: text("external_ingest_run_id"),
  externalIngestHeartbeatAt: timestamp("external_ingest_heartbeat_at", { withTimezone: true }),
  // How far the running sync is (`SyncProgressState`, app/_components/
  // sync-steps.ts), for the pages that show it.
  externalIngestProgress: jsonb("external_ingest_progress"),
  // The batch this set came from (see ingestBatches). Loose reference, no
  // foreign key: it only drives the batch log.
  ingestBatchId: text("ingest_batch_id"),
  // The normalized OCR title batch grouping matched on. Lets a later batch
  // find this set before its analysis has named it (lib/ingest-grouping.ts).
  ingestTitle: text("ingest_title"),
  // "Trenger tilsyn": set when grouping was unsure where these pages belong
  // ("no-title" | "ambiguous" | "similar"); cleared when the director decides.
  reviewReason: text("review_reason"),
  // Note set ids the pages might belong to, offered first in the picker.
  reviewCandidates: jsonb("review_candidates"),
  // When the set, after its first analysis, was compared with the org's
  // other sets for the same song. Once only, so "Behold som nytt notesett"
  // sticks through later re-analyses (lib/note-set-duplicates.ts).
  duplicateCheckedAt: timestamp("duplicate_checked_at", { withTimezone: true }),
  // Last time grouping added pages to this set. Newer than
  // externalIngestedAt means the archive is behind ("Nye sider etter synk").
  pagesAddedAt: timestamp("pages_added_at", { withTimezone: true }),
  // Last time a member opened the set's page. A set that arrived by batch
  // and was never opened, or got pages after it was last opened, shows as
  // "Ny" / "Nye sider" until someone looks (lib/new-marker.ts).
  lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }),
  // What the last analysis, or the last manual voice edit, found about the
  // voices: { found, total, missing, short, hasOverview }. Stored so the
  // list pages can tell "Mangler stemmer" from "Klar til godkjenning"
  // without loading every page (lib/voice-summary.ts). The set's status is
  // derived from this and the other columns here (lib/note-set-status.ts).
  voiceSummary: jsonb("voice_summary"),
  // Voice names a member typed over the detected ones (`VoiceNames`,
  // lib/voice-names.ts): { "<name>|<key>|<voice>|<clef>": "Percussion I" }.
  // Kept through re-analysis; shown on the set's page and used as the
  // Styreportalen file name. Null until someone renames a voice.
  voiceNames: jsonb("voice_names"),
  // Voices a member merged into another voice of the set ("Flytt sidene
  // dit" on a rename, `MergedVoices`, lib/voice-names.ts):
  // { "<merged voice id>": "<voice id it went into>" }. Its expected entry is
  // left out of the voice list, also after re-analysis. Null until a merge.
  mergedVoices: jsonb("merged_voices"),
  // Analysis found the set looks like two or more pieces (`SplitSuggestion`,
  // lib/split-suggestion.ts): the pages of each, a title guess and a
  // confidence. Rewritten on every analysis; null when it looks like one
  // piece. The set's page offers to split it (docs/use-cases.md, UC-6b).
  splitSuggestion: jsonb("split_suggestion"),
  // "Avvis" on that offer. Sticks through later analyses: the suggestion is
  // still stored, but not shown, and voice-dedupe runs on the whole set again.
  splitSuggestionDismissedAt: timestamp("split_suggestion_dismissed_at", { withTimezone: true }),
  // The set this one was split from as another edition of its song
  // (lib/edition-split.ts): the flex edition, or a third one. The two are
  // never merged or matched with each other by the pipeline. Null for every
  // other set, and again when that set is deleted.
  editionOfNoteSetId: text("edition_of_note_set_id").references((): AnyPgColumn => noteSets.id, {
    onDelete: "set null",
  }),
  // The set's music reference (lib/music-reference.ts): the file ids of two
  // voices whose music matches, which stray pages are compared with. Empty
  // when no two voices matched; null until picked. Ids only.
  musicReference: jsonb("music_reference").$type<string[]>(),
  // What the sweep has left to do for it: pick the pages, or compare the
  // waiting pages with a set that just became sure. Null: nothing.
  musicReferenceStep: text("music_reference_step").$type<MusicReferenceStep>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

/**
 * One row per voice rename on a set's page ("Gi stemmen nytt navn"). A rename
 * says the parser named the voice wrong, so this is the log we read to
 * improve it (docs/spec.md, *Renamed voices*). Append-only and without
 * foreign keys, like `email_deliveries`: the record outlives the note set.
 */
export const voiceNameCorrections = pgTable(
  "voice_name_corrections",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    noteSetId: text("note_set_id").notNull(),
    /** `voiceNameId` of the voice (lib/voice-names.ts). */
    voiceId: text("voice_id").notNull(),
    /** { name, key, voice, clef, group } the parser gave the voice. */
    instrument: jsonb("instrument").notNull(),
    /** The heading Notegruva showed before any rename ("Mallet Percussion (...)"). */
    detectedName: text("detected_name").notNull(),
    /** The overview's own OCR text for the voice, when it has one. */
    overviewRaw: text("overview_raw"),
    /** What the voice was called right before this edit. */
    previousName: text("previous_name").notNull(),
    /** The member's name; null when they reset it to the detected one. On a
     *  merge, the name of the voice the pages went into. */
    newName: text("new_name"),
    /** Set on a merge ("Flytt sidene dit"): the `voiceNameId` the voice's
     *  pages were moved to. The voice was not a voice of its own. */
    mergedInto: text("merged_into"),
    /** Set on a row "Ny stemme" wrote (lib/voice-create.ts), not a rename:
     *  what the typed name became. "custom": a voice the parser does not
     *  know (`new_name` is a candidate for a parser alias); "known": the
     *  parser read it as an instrument; "existing": a voice the set had. */
    createdAs: text("created_as"),
    /** With `created_as`: the first OCR lines of the page the voice was made
     *  for, one per line. Where the parser should have found the name. */
    pageText: text("page_text"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    createdAtIdx: index("voice_name_corrections_created_at_idx").on(t.createdAt),
  }),
)

/**
 * One row per thing a member did by hand to a note set or its pages: every
 * edit, move, merge, verdict, delete and re-run (lib/manual-actions.ts, which
 * also lists the action names). Read later to find what people keep doing
 * that the pipeline could do for them (docs/spec.md, *Manual action log*).
 * Append-only and without foreign keys, like `voice_name_corrections`: the
 * record outlives the set and the pages. It says what was done, never who
 * did it: no email, user id or hash of one.
 */
export const manualActions = pgTable(
  "manual_actions",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    /** The set the action was done on. For a merge or a move, the set the
     *  pages left; for pages placed from the unsorted area, the set they
     *  went to. */
    noteSetId: text("note_set_id").notNull(),
    /** Dotted name: "page.voice.set", "set.merge" (`MANUAL_ACTIONS`). */
    action: text("action").notNull(),
    /** The pages the action named, when it named any (string[]). */
    fileIds: jsonb("file_ids"),
    /** The set and those pages as they were right before the action
     *  (`{ set, pages, pagesTotal }`), with who had set each value: analysis
     *  or a person. */
    before: jsonb("before"),
    /** What the member chose: the action's own input and outcome. */
    after: jsonb("after"),
    /** What the pipeline had read at that moment: the latest analysis'
     *  answer for the set and for each page, and each page's top OCR lines.
     *  Copied here because a re-run overwrites it and a delete removes it. */
    machine: jsonb("machine"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    createdAtIdx: index("manual_actions_created_at_idx").on(t.createdAt),
    noteSetIdx: index("manual_actions_note_set_idx").on(t.noteSetId),
  }),
)

export const externalSessions = pgTable(
  "external_sessions",
  {
    orgId: text("org_id").notNull(),
    portal: text("portal").notNull(),
    storageState: jsonb("storage_state").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenValidAt: timestamp("last_seen_valid_at", { withTimezone: true }),
    // Set while a saved login (email + password) for this portal is in WorkOS
    // Vault (lib/external/saved-login.ts). The password itself is never here.
    loginEmail: text("login_email"),
    loginSavedAt: timestamp("login_saved_at", { withTimezone: true }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.portal] }),
  }),
)

/**
 * The org's bulk upload to the portal while it is checked or waits for the
 * director's answer (`BulkSyncRun` in app/_components/bulk-sync-model.ts):
 * one question that covers many sets, so it is no column of one set. At most
 * one row per org; gone once its sets are queued. See lib/external/bulk-sync.ts
 * and docs/spec.md, *Synchronization* → *The stored bulk run*.
 */
export const externalBulkSyncs = pgTable("external_bulk_syncs", {
  orgId: text("org_id").primaryKey(),
  run: jsonb("run").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

/**
 * One inbound email address per organization — the email ingestion channel.
 *
 * The address is `<token>@<EMAIL_INGEST_DOMAIN>`, and the token is the *only*
 * thing that maps mail to an org, so it is generated unguessable (see
 * lib/ids.ts createInboxToken) and can be rotated if it leaks. Created lazily
 * the first time the org's settings page is opened. See lib/org-inbox.ts.
 */
export const orgInboxes = pgTable("org_inboxes", {
  orgId: text("org_id").primaryKey(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  rotatedAt: timestamp("rotated_at", { withTimezone: true }),
})

/**
 * Log of every inbound email that reached the ingestion endpoint, accepted or
 * not. Mail that is silently dropped is indistinguishable from mail that never
 * arrived, so a rejection has to leave a trace the director can read (see
 * /innstillinger). Deliberately without foreign keys, like `stage_timings`:
 * the record must survive deletion of the note set it created, and an unknown
 * address has no org at all — hence the nullable `org_id`.
 */
export const emailDeliveries = pgTable(
  "email_deliveries",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id"),
    toAddress: text("to_address").notNull(),
    fromAddress: text("from_address").notNull(),
    subject: text("subject"),
    messageId: text("message_id"),
    status: emailDeliveryStatusEnum("status").notNull(),
    /** Human-readable rejection/failure detail — also the SMTP bounce text. */
    reason: text("reason"),
    /** Loose reference to the note set this delivery created, when accepted. */
    noteSetId: text("note_set_id"),
    attachmentCount: integer("attachment_count").notNull().default(0),
    /**
     * Held-attachment state, set only when an unapproved sender's mail carried
     * usable files (see lib/email-hold.ts). While `held_until` is in the
     * future the blobs still exist and the delivery can be replayed by
     * approving the sender; past it they are purged and this clears. Bounded
     * on purpose — we are storing files from a sender we have not trusted.
     */
    heldUntil: timestamp("held_until", { withTimezone: true }),
    /** [{ blobId, name, mimeType, size }] — the real names live here, not in
     *  the blob keys, since one hold can mix PDFs and images. */
    heldFiles: jsonb("held_files"),
    /**
     * [{ provider, providerName, url }] — share links found in the body when
     * the message carried no usable attachments (see lib/email-share-links.ts).
     * Kept so the settings page can hand the director the link the sender
     * meant to send, rather than only telling them something went wrong.
     */
    shareLinks: jsonb("share_links"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    orgIdx: index("email_deliveries_org_idx").on(t.orgId),
    receivedAtIdx: index("email_deliveries_received_at_idx").on(t.receivedAt),
  }),
)

/**
 * Extra addresses an org accepts inbound mail from, beyond its WorkOS members.
 *
 * Exists because the sender most likely to mail in scans often isn't a member:
 * a second personal address, or a scanner that sends from its own device
 * address. Approving is per exact address, never per domain — a domain rule on
 * a public host (gmail.com, proton.me) would open the channel to anyone.
 */
export const orgAllowedSenders = pgTable(
  "org_allowed_senders",
  {
    orgId: text("org_id").notNull(),
    /** Lowercased envelope address. */
    address: text("address").notNull(),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    /** Who approved it, for the audit trail the settings page shows. */
    addedBy: text("added_by"),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.orgId, t.address] }),
  }),
)

/**
 * One SFTP login per organization: the SFTP ingestion channel's credential.
 * Write-only by construction in the gateway, so a leaked password lets someone
 * upload into the org's batch and nothing more. Only a scrypt hash is stored;
 * the password is shown once when created. See lib/sftp-account.ts.
 */
export const sftpAccounts = pgTable("sftp_accounts", {
  orgId: text("org_id").primaryKey(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  rotatedAt: timestamp("rotated_at", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
})

/**
 * Per-org usage. `note_sets_created` counts every note set the org has ever
 * made, by hand or by batch sorting; deleting a set does not lower it. A demo
 * org's limit is checked against it (lib/org-plan.ts).
 */
export const orgUsage = pgTable("org_usage", {
  orgId: text("org_id").primaryKey(),
  noteSetsCreated: integer("note_sets_created").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

/**
 * How many bytes each org had in remote storage on a day (Norwegian date),
 * counted once a day by `snapshotStorage` (lib/metrics/storage-usage.ts) and
 * read by the cost report and the *Kostnad* tab. `org_id` is empty for blobs
 * of no known page.
 */
export const storageUsage = pgTable(
  "storage_usage",
  {
    day: text("day").notNull(),
    orgId: text("org_id").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.day, t.orgId] }) }),
)

/**
 * One ingestion session: a drop on the home page, a printer's SFTP session,
 * or one email. Files land in a staging note set while the batch is `open`;
 * once it is complete it is `closed`, and when every file has been OCR'd it
 * is `grouped` into songs, matched against existing note sets. At most one
 * open SFTP batch per org (partial unique index, created in
 * instrumentation.ts). See lib/ingest-batch.ts and docs/spec.md, *Batch
 * ingestion*.
 */
export const ingestBatches = pgTable(
  "ingest_batches",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    /** "upload" | "sftp" | "email", or "moved": pages a person moved out of
     *  a note set into the staging area (lib/note-set-split.ts). */
    channel: text("channel").notNull().default("sftp"),
    /** A "moved" batch: the set its pages came out of. Grouping never puts
     *  them back there on its own (docs/spec.md, *Unsorted pages*). */
    movedFromNoteSetId: text("moved_from_note_set_id"),
    /** Stands in for pages with no readable title (an email subject). */
    titleHint: text("title_hint"),
    /** [{ noteSetId, kind: "new" | "added" | "review" }], set by grouping;
     *  the notification waits for every one of these sets. */
    outcome: jsonb("outcome"),
    /** Pages grouping could not place (no readable title): they stay in the
     *  staging set, shown under Filer, until someone places them or a later
     *  batch is sorted together with them. Zero once every page has a set. */
    unsortedPages: integer("unsorted_pages").notNull().default(0),
    status: ingestBatchStatusEnum("status").notNull().default("open"),
    /** The batch counts as complete once this passes with no new file. */
    quietAt: timestamp("quiet_at", { withTimezone: true }).notNull(),
    stagingNoteSetId: text("staging_note_set_id").notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    groupedAt: timestamp("grouped_at", { withTimezone: true }),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    /** When the early "scan looks cut off" email went out (lib/scan-cut.ts). */
    scanCutWarnedAt: timestamp("scan_cut_warned_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    orgIdx: index("ingest_batches_org_idx").on(t.orgId),
  }),
)

/**
 * Each file uploaded into a batch. `sortStart` is the first `sort_order` its
 * pages landed at, so any page row (including multi-voice slices the worker
 * creates between pages) can be traced back to the file it came from: the
 * document with the largest `sortStart` at or below the row's `sort_order`.
 */
export const ingestBatchDocuments = pgTable(
  "ingest_batch_documents",
  {
    id: text("id").primaryKey(),
    batchId: text("batch_id").notNull(),
    name: text("name").notNull(),
    size: integer("size").notNull().default(0),
    sortStart: integer("sort_start").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    batchIdx: index("ingest_batch_documents_batch_idx").on(t.batchId),
  }),
)

/**
 * "Ikke her" on a suggestion that an unsorted page may belong to a note set
 * (lib/staging-suggestions.ts): that page is not suggested for that set
 * again. The row goes with the page or the set.
 */
export const stagingSuggestionDismissals = pgTable(
  "staging_suggestion_dismissals",
  {
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    noteSetId: text("note_set_id")
      .notNull()
      .references(() => noteSets.id, { onDelete: "cascade" }),
    orgId: text("org_id").notNull(),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.fileId, t.noteSetId] }),
    orgIdx: index("staging_suggestion_dismissals_org_idx").on(t.orgId),
  }),
)

/** One page of a gather: the set it came from, or null for an unsorted page. */
export interface GatheredPage {
  fileId: string
  fromNoteSetId: string | null
}

/**
 * Pages gathered into a set by a line of text (lib/text-gather.ts): what
 * "Angre" needs to put each one back. The row goes with the set.
 */
export const pageGathers = pgTable(
  "page_gathers",
  {
    id: text("id").primaryKey(),
    orgId: text("org_id").notNull(),
    noteSetId: text("note_set_id")
      .notNull()
      .references(() => noteSets.id, { onDelete: "cascade" }),
    texts: jsonb("texts").$type<string[]>().notNull(),
    pages: jsonb("pages").$type<GatheredPage[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
  },
  (t) => ({
    noteSetIdx: index("page_gathers_note_set_idx").on(t.noteSetId),
    orgIdx: index("page_gathers_org_idx").on(t.orgId),
  }),
)

export type OmrJobStatus = "pending" | "claimed" | "done" | "failed"

/**
 * Pages waiting for the OMR service to read their music (lib/omr-jobs.ts,
 * docs/spec, *Matching by music*). One row per page, kept after the page is
 * read: `done` means its bar facts are stored (blob category `bars`) and it
 * is not read again. A claim older than 5 minutes is given out again, three
 * times at most. `scoredAt` is set when the pass has judged the batch with
 * this page read, so a pass that died halfway is found and finished.
 */
export const omrJobs = pgTable(
  "omr_jobs",
  {
    fileId: text("file_id")
      .primaryKey()
      .references(() => files.id, { onDelete: "cascade" }),
    /** The batch whose pass asked for the page. */
    batchId: text("batch_id").notNull(),
    status: text("status").$type<OmrJobStatus>().notNull().default("pending"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    /** Times the page was handed to the service. */
    attempts: integer("attempts").notNull().default(0),
    /** Why reading failed: a short name of the failure, never what was read. */
    error: text("error"),
    scoredAt: timestamp("scored_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    batchIdx: index("omr_jobs_batch_idx").on(t.batchId),
    statusIdx: index("omr_jobs_status_idx").on(t.status),
  }),
)

/**
 * The note set a page's music matched (lib/music-pass.ts): the best set, the
 * next best one, and when the match placed the page (null: it is a
 * suggestion). One row per page, written once. Scores only: what was read
 * from the page is a blob.
 */
export const musicMatches = pgTable(
  "music_matches",
  {
    fileId: text("file_id")
      .primaryKey()
      .references(() => files.id, { onDelete: "cascade" }),
    noteSetId: text("note_set_id")
      .notNull()
      .references(() => noteSets.id, { onDelete: "cascade" }),
    orgId: text("org_id").notNull(),
    score: doublePrecision("score").notNull(),
    nextNoteSetId: text("next_note_set_id").references(() => noteSets.id, { onDelete: "set null" }),
    nextScore: doublePrecision("next_score"),
    placedAt: timestamp("placed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    orgIdx: index("music_matches_org_idx").on(t.orgId),
    noteSetIdx: index("music_matches_note_set_idx").on(t.noteSetId),
  }),
)

export const files = pgTable(
  "files",
  {
  id: text("id").primaryKey(),
  noteSetId: text("note_set_id")
    .notNull()
    .references(() => noteSets.id),
  originalName: text("original_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  status: fileStatusEnum("status").notNull().default("pending"),
  // The uploaded file this page came from (see ingestBatchDocuments), for
  // pages that arrived through a batch. Loose reference, no foreign key. Set
  // at intake and copied to the voice slices a worker cuts from the page, so
  // the files view can follow a document's pages after batch sorting has
  // moved them into other note sets.
  batchDocumentId: text("batch_document_id"),
  // Set when a drain worker claims this file for processing. Used by the pull
  // queue's atomic claim (FOR UPDATE SKIP LOCKED) to reclaim files left stuck
  // in `processing` past the visibility timeout — see lib/ingest-queue.ts.
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  // How many times a worker took this page over from a stale claim: the worker
  // holding it died (out of memory, say) or stalled. A page handed back on a
  // deploy goes back `pending` and does not count. At MAX_PAGE_CRASHES the page
  // is failed instead of handed out again (lib/ingest-queue.ts).
  staleClaims: integer("stale_claims").notNull().default(0),
  // How the next worker that claims this page reads it again, set by a re-run
  // a person starts (lib/rerun-pages.ts): `raw` runs orient, clean and OCR
  // from the raw scan ("Kjør OCR + analyse på nytt"). Null: the queue's usual
  // path. Cleared in the write that marks the page done. `vision` ("Kjør AI
  // OCR") was a second value until 2026-12-15; a row that still has it is
  // read on the usual path.
  rerunMode: text("rerun_mode").$type<"raw">(),
  errorMessage: text("error_message"),
  // Source-PDF fan-out: a PDF upload stores the whole document once (under
  // `sourceId`, blob category "source") and inserts one `pending` page row per
  // page carrying (sourceId, sourcePageNumber) but no raw/cleaned blob yet. A
  // worker claims each page, renders+cleans+OCRs it independently, so the heavy
  // per-page work fans out across the pool instead of being done up front on
  // the web tier. Null for direct image uploads (those carry rawBlobUrl). See
  // lib/source-cache.ts and lib/ingest-queue.ts (processClaimedFile).
  sourceId: text("source_id"),
  sourcePageNumber: integer("source_page_number"),
  rawBlobUrl: text("raw_blob_url"),
  // When this page's `original` blob stops being available. Null when it never
  // had one: pages processed before originals were kept (lib/original-scan.ts).
  originalExpiresAt: timestamp("original_expires_at", { withTimezone: true }),
  /** Ink runs up to this edge of the scan frame, read before the page was turned
   *  or cropped: `{ edge, gap }` (lib/scan-cut.ts). Null when the page looks whole. */
  scanCut: jsonb("scan_cut"),
  /** Pixels of pencil strokes on the page as scanned, at the analysis width
   *  (`measurePencil`, docs/spec.md *Dedupe*: **Copies with pencil marks lose
   *  canonical**). Null when not measured: a page stored before 2026-12-17
   *  until `pnpm ops backfill-pencil-marks` reads it. */
  pencilMarks: integer("pencil_marks"),
  cleanedBlobUrl: text("cleaned_blob_url"),
  previewBlobUrl: text("preview_blob_url"),
  /** The cleaned page at screen size for the lightbox (WebP, at most 1600 px
   *  wide). Null until made: the image route then serves the cleaned page. */
  displayBlobUrl: text("display_blob_url"),
  cleanAnalysis: jsonb("clean_analysis"),
  duplicateOfId: text("duplicate_of_id"),
  // The scan this page gave its place to when dedupe replaced it: its
  // sort_order and the voice and category a person set (run-dedupe.ts). A
  // re-run finds the same pair again, and this keeps it from handing over
  // twice, over what a person set on the new scan since. Cleared when a
  // person puts the page back in use.
  handedOverToId: text("handed_over_to_id"),
  // When a member picked this version of the page with "Bruk denne". A
  // re-analysis keeps it in use among the versions it links, after one that is
  // approved (lib/dedupe-inputs.ts). Cleared when another version is picked.
  versionPickedAt: timestamp("version_picked_at", { withTimezone: true }),
  ignoredAt: timestamp("ignored_at", { withTimezone: true }),
  // Who last decided whether the page is ignored: "auto" for a blank page the
  // pipeline found, "manual" for a member. A member's decision survives a
  // re-run, also when they included a blank page (lib/detect-ignored.ts).
  ignoredSource: assignmentSourceEnum("ignored_source"),
  pageCategory: pageCategoryEnum("page_category"),
  pageCategorySource: assignmentSourceEnum("page_category_source"),
  assignedInstrument: jsonb("assigned_instrument"),
  assignedInstrumentSource: assignmentSourceEnum("assigned_instrument_source"),
  // When a person took the page off its voice (`unassignVoicePage`), which
  // leaves it with no category, category source "manual" and no voice. A scan
  // of the same page made after this moment replaces it and gets the voice; a
  // copy that was already there stays its older version
  // (lib/voice-unassigned.ts). Null on rows from before the column: they
  // count from the page's own created_at. Cleared when a person gives the
  // page a voice or a category again.
  voiceUnassignedAt: timestamp("voice_unassigned_at", { withTimezone: true }),
  // "Trenger ny skann": a member looked at the page and wants it scanned
  // again (docs/use-cases.md, *Workflow* → *Rescans*). Set per page, or for
  // every page of a voice at once. A note for whoever stands at the scanner,
  // not a gate: approval and sync ignore it. A duplicate or ignored page does
  // not count, so preferring a new scan over the flagged one settles it.
  // rescan_requested_by is the member's email, like approved_by.
  rescanRequestedAt: timestamp("rescan_requested_at", { withTimezone: true }),
  rescanRequestedBy: text("rescan_requested_by"),
  // "Godkjent" on one page: a member looked at it and it is good
  // (docs/use-cases.md, *Workflow* → *Page review*). One of a page's three
  // verdicts with rescan and ignored, never two at once (lib/page-verdict.ts).
  // A progress mark only: the set's own approved_at is what unlocks the sync.
  // Cleared when the image is edited. page_approved_by is the member's email.
  pageApprovedAt: timestamp("page_approved_at", { withTimezone: true }),
  pageApprovedBy: text("page_approved_by"),
  // "Rediger bilde" changed this page's image (rotate, crop) and the set has
  // not been analysed again since (lib/image-edits.ts). The edit does not
  // start a re-analysis, so a member can fix several pages in a row; the
  // set's page offers the re-run. Cleared when a re-analysis starts.
  imageEditedAt: timestamp("image_edited_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    batchDocumentIdx: index("files_batch_document_idx").on(t.batchDocumentId),
    rescanIdx: index("files_rescan_requested_idx").on(t.rescanRequestedAt),
  }),
)

export const stageRuns = pgTable("stage_runs", {
  id: text("id").primaryKey(),
  stage: text("stage").notNull(),
  fileId: text("file_id").references(() => files.id),
  noteSetId: text("note_set_id")
    .notNull()
    .references(() => noteSets.id),
  status: stageStatusEnum("status").notNull().default("pending"),
  result: jsonb("result"),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

/**
 * Append-only historical record of per-stage pipeline timings, written by the
 * telemetry DB sink. Deliberately separate from the valuable `stage_runs`
 * data and intentionally without foreign keys: timings are diagnostic exhaust
 * that should survive note-set/file deletion and never block the hot path with
 * referential checks. `note_set_id`/`file_id` are loose references for
 * grouping. `stage` is a dotted name (e.g. "extract", "ocr.paddle-base").
 */
export const stageTimings = pgTable(
  "stage_timings",
  {
    id: text("id").primaryKey(),
    stage: text("stage").notNull(),
    noteSetId: text("note_set_id"),
    fileId: text("file_id"),
    pageNumber: integer("page_number"),
    durationMs: integer("duration_ms").notNull(),
    success: boolean("success").notNull().default(true),
    detail: jsonb("detail"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    stageIdx: index("stage_timings_stage_idx").on(t.stage),
    noteSetIdx: index("stage_timings_note_set_idx").on(t.noteSetId),
    recordedAtIdx: index("stage_timings_recorded_at_idx").on(t.recordedAt),
  }),
)

export const noteSetsRelations = relations(noteSets, ({ one, many }) => ({
  files: many(files),
  stageRuns: many(stageRuns),
  coverFile: one(files, {
    fields: [noteSets.coverFileId],
    references: [files.id],
    relationName: "coverFile",
  }),
}))

export const filesRelations = relations(files, ({ one, many }) => ({
  noteSet: one(noteSets, {
    fields: [files.noteSetId],
    references: [noteSets.id],
  }),
  duplicateOf: one(files, {
    fields: [files.duplicateOfId],
    references: [files.id],
    relationName: "duplicates",
  }),
  duplicates: many(files, { relationName: "duplicates" }),
  stageRuns: many(stageRuns),
}))

export const stageRunsRelations = relations(stageRuns, ({ one }) => ({
  file: one(files, {
    fields: [stageRuns.fileId],
    references: [files.id],
  }),
  noteSet: one(noteSets, {
    fields: [stageRuns.noteSetId],
    references: [noteSets.id],
  }),
}))

// One request becomes an immutable MusicXML revision. Re-reading never
// replaces an approved edition. The owning set supplies the tenant boundary.
export const studioVersions = pgTable("studio_versions", {
  id: text("id").primaryKey(),
  setId: text("set_id").notNull().references(() => noteSets.id, { onDelete: "cascade" }),
  voice: text("voice").notNull(),
  name: text("name").notNull(),
  source: text("source").notNull(),
  reason:text("reason"),
  bars:integer("bars"),
  pages: jsonb("pages").$type<string[]>().notNull().default([]),
  status: text("status").notNull().default("ready"),
  progress: integer("progress").notNull().default(0),
  cost: doublePrecision("cost"),
  details: jsonb("details").notNull().default([]),
  xml: text("xml"),
  approved: boolean("approved").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  touchedAt: timestamp("touched_at", { withTimezone: true }).defaultNow().notNull(),
})

// Disposable work, independent of review, processing and archive status.
export const noteExports = pgTable("note_exports", {
  id: text("id").primaryKey(),
  noteSetId: text("note_set_id").notNull().references(() => noteSets.id, { onDelete: "cascade" }),
  orgId: text("org_id").notNull(),
  format: text("format").$type<"pdf" | "zip" | "part">().notNull(),
  part: text("part"),
  revision: text("revision").notNull(),
  status: text("status").$type<"pending" | "running" | "ready" | "failed" | "changed">().notNull().default("pending"),
  blobId: text("blob_id"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
})
