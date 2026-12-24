import { sql } from "drizzle-orm"
import type { SQL } from "drizzle-orm"
import { initErrorReporting, logger } from "@/lib/log"

const log = logger("boot")

/** Minimal surface `syncSchema` needs — satisfied by any drizzle driver. */
interface SchemaSyncDb {
  execute(query: SQL): Promise<unknown>
}

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return

  // First, so anything that fails below is itself reported. A no-op without
  // SENTRY_DSN, and idempotent — server.ts already called it in production.
  initErrorReporting()

  // AI is opt-in per organization. Outside a `withOrgFeature(…, "ai", …)` scope nothing may
  // reach a model, so a code path nobody wrapped sends no customer data
  // (lib/org-features.ts; docs/spec.md, *AI is opt-in per organization*).
  const { setAiDefault } = await import("@notegruva/core/ai-policy")
  setAiDefault(false)

  // Install the metrics sink before any pipeline code resolves it. Default to
  // the DB-backed sink (the historical `stage_timings` record); `file` /
  // `console` / `none` fall through to telemetry's own env-driven registry.
  const metricsSink = process.env.METRICS_SINK?.trim() || "db"
  if (metricsSink === "db" && process.env.DATABASE_URL) {
    const telemetry = await import("@notegruva/telemetry")
    const { DbMetricsSink } = await import("@/lib/metrics/db-sink")
    telemetry.setMetricsSink(new DbMetricsSink())
    // Confirms register() ran and selected the DB sink (rules out a stray
    // METRICS_SINK or register never firing). It does NOT prove the stage code
    // resolves the same singleton — that only holds while @notegruva/telemetry
    // is external (next.config.ts), and is verified end-to-end by stage_timings
    // actually filling after a run.
    console.log("[metrics] db sink installed")
  }

  if (process.env.DATABASE_URL) {
    if (isLocalPostgres(process.env.DATABASE_URL)) {
      log.warn("DATABASE_URL is a local Postgres", { host: new URL(process.env.DATABASE_URL).hostname })
    } else {
      warnIfNotPooled(process.env.DATABASE_URL)
    }

    const { db } = await import("@/db/index")
    await syncSchema(db)
    if (process.env.NOTESTUDIO_ENABLED === "true" && (!process.env.FLY_PROCESS_GROUP || process.env.FLY_PROCESS_GROUP === "app")) {
      const { startStudio } = await import("@/lib/studio/queue")
      startStudio()
    }
    startVoiceSummaryBackfill()
    startSyncQueue()
    startWorkerLoop()
    if (process.env.FLY_PROCESS_GROUP === "app" && process.env.FLY_EPHEMERAL_WORKER_REGION) {
      // Temporary workers disappear on a crash. This deployment has no
      // permanent worker to pick up a claim once its lease expires.
      import("@/lib/ephemeral-recovery")
        .then(({ startEphemeralRecovery }) => startEphemeralRecovery())
        .catch(err => log.error("page recovery start failed", err))
    }
  }
}

/**
 * Take up Styreportalen syncs a stopped machine left (a deploy restarts every
 * machine) or that were queued while none ran (lib/external/sync-queue.ts).
 * On the sync machine this drains the queue; on a web machine it wakes the
 * sync machine if anything waits.
 */
function startSyncQueue(): void {
  // The check must wrap the import itself: Next drops the block from the edge
  // build only then, and the queue pulls in Playwright, which edge can't bundle.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    import("@/lib/external/sync-queue")
      .then(({ kickSyncQueue }) => kickSyncQueue({ force: true }))
      .catch((err) => {
        log.error("sync queue start failed", err)
      })
  }
}

/**
 * On a `worker` machine, start the loop that drains queued pages and stops the
 * machine once the queue stays empty (lib/worker-loop.ts). At boot so a worker
 * that Fly restarted after a crash takes work again without waiting for a
 * claim. A no-op on every other machine and in dev.
 */
function startWorkerLoop(): void {
  if (process.env.FLY_PROCESS_GROUP !== "worker") return
  if (process.env.NEXT_RUNTIME === "nodejs") {
    import("@/lib/worker-loop")
      .then(({ startWorkerLoop }) => startWorkerLoop())
      .catch((err) => {
        log.error("worker loop start failed", err)
      })
  }
}

/**
 * Sets analyzed before `voice_summary` existed get theirs computed now, so
 * the home page can place them in the right stage (lib/note-set-status.ts).
 * So do sets whose summary was stored before it counted pages with no voice.
 * Fire-and-forget: boot must not wait on it, and after the first pass it
 * finds nothing to do.
 */
function startVoiceSummaryBackfill(): void {
  import("@/lib/voice-summary")
    .then(({ backfillVoiceSummaries }) => backfillVoiceSummaries())
    .then((count) => {
      if (count > 0) console.log(`[boot] voice summary backfilled for ${count} note sets`)
    })
    .catch((err) => {
      log.error("voice summary backfill failed", err)
    })
}

/** A database on this machine: the throwaway cluster `pnpm dev:db` starts. */
export function isLocalPostgres(databaseUrl: string): boolean {
  try {
    const host = new URL(databaseUrl).hostname
    return host === "127.0.0.1" || host === "localhost" || host === "::1"
  } catch {
    return false
  }
}

/**
 * Going wide (MAX_FLEET workers × DB_POOL_MAX connections each) is only safe
 * through the host's PgBouncer pooler, which bounds server-side connections.
 * Neon's pooler has `-pooler` in the hostname; PlanetScale's is port 6432 on
 * the same host (5432 is direct). A direct URL would let the fleet exhaust the
 * connection limit under a burst. We only warn (not throw) so a plain local
 * Postgres still runs.
 */
function warnIfNotPooled(databaseUrl: string): void {
  if (isDirectDatabaseUrl(databaseUrl)) {
    log.warn(
      `DATABASE_URL points at a direct (non-pooled) database host. Under fan-out ` +
        `(MAX_FLEET × DB_POOL_MAX connections) this can exhaust the connection ` +
        `limit: use the PgBouncer URL (Neon "-pooler" host, PlanetScale port 6432).`,
      { host: new URL(databaseUrl).hostname },
    )
  }
}

/** True for a hosted database URL that skips its PgBouncer pooler. Hosts we
 *  don't know, and URLs that don't parse, count as pooled. */
export function isDirectDatabaseUrl(databaseUrl: string): boolean {
  let url: URL
  try {
    url = new URL(databaseUrl)
  } catch {
    return false
  }
  const host = url.hostname
  if (host.endsWith(".neon.tech")) return !host.includes("-pooler")
  if (host.endsWith(".psdb.cloud")) return url.port !== "6432"
  return false
}

/**
 * Idempotent boot-time schema sync — the only migration mechanism that runs
 * automatically (drizzle-kit generates SQL files for reference, but they are
 * not executed at runtime; see backend SKILL). Every statement is guarded with
 * `IF NOT EXISTS` / existence checks so it's safe to run on every startup
 * regardless of current DB state. Extracted from `register()` so the test
 * harness can apply the same increments to an ephemeral database.
 */
export async function syncSchema(db: SchemaSyncDb): Promise<void> {
  await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'stage_status') THEN
        CREATE TYPE "public"."stage_status" AS ENUM('blocked','pending','processing','done','failed');
      END IF;
    END $$`)

    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'note_set_pipeline_status') THEN
        CREATE TYPE "public"."note_set_pipeline_status" AS ENUM('file_processing','deduping','analyzing','storing','done','failed');
      END IF;
    END $$`)

    await db.execute(sql`CREATE TABLE IF NOT EXISTS "stage_runs" (
      "id" text PRIMARY KEY NOT NULL,
      "stage" text NOT NULL,
      "file_id" text REFERENCES "public"."files"("id"),
      "note_set_id" text NOT NULL REFERENCES "public"."note_sets"("id"),
      "status" "stage_status" DEFAULT 'pending' NOT NULL,
      "result" jsonb,
      "error" text,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL
    )`)

    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'pipeline_status'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "pipeline_status" "note_set_pipeline_status" DEFAULT 'file_processing' NOT NULL;
      END IF;
    END $$`)

    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'files' AND column_name = 'preview_blob_url'
      ) THEN
        ALTER TABLE "files" ADD COLUMN "preview_blob_url" text;
      END IF;
    END $$`)

    // Add "deduping" to note_set_pipeline_status enum (before "storing")
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_enum
        WHERE enumlabel = 'deduping'
          AND enumtypid = (SELECT oid FROM pg_type WHERE typname = 'note_set_pipeline_status')
      ) THEN
        ALTER TYPE "public"."note_set_pipeline_status" ADD VALUE 'deduping' BEFORE 'storing';
      END IF;
    END $$`)

    // Add "analyzing" to note_set_pipeline_status enum (before "storing")
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_enum
        WHERE enumlabel = 'analyzing'
          AND enumtypid = (SELECT oid FROM pg_type WHERE typname = 'note_set_pipeline_status')
      ) THEN
        ALTER TYPE "public"."note_set_pipeline_status" ADD VALUE 'analyzing' BEFORE 'storing';
      END IF;
    END $$`)

    // Add duplicate_of_id column to files
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'files' AND column_name = 'duplicate_of_id'
      ) THEN
        ALTER TABLE "files" ADD COLUMN "duplicate_of_id" text;
      END IF;
    END $$`)

    // Add ignored_at column to files
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'files' AND column_name = 'ignored_at'
      ) THEN
        ALTER TABLE "files" ADD COLUMN "ignored_at" timestamp with time zone;
      END IF;
    END $$`)

    // Add storage_mode enum and column to note_sets
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'storage_mode') THEN
        CREATE TYPE "public"."storage_mode" AS ENUM('local','remote');
      END IF;
    END $$`)

    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'storage_mode'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "storage_mode" "storage_mode" DEFAULT 'remote' NOT NULL;
      END IF;
    END $$`)

    // Add metadata column to note_sets for loose key-value metadata
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'metadata'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "metadata" jsonb;
      END IF;
    END $$`)

    // Migrate arranger from text to text[]. Splits any existing comma-joined
    // arranger string into an array. udt_name is 'text' for scalar and '_text'
    // for arrays, so we only run this when the column is still scalar.
    await db.execute(sql`DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets'
          AND column_name = 'arranger'
          AND udt_name = 'text'
      ) THEN
        ALTER TABLE "note_sets"
          ALTER COLUMN "arranger" TYPE text[] USING
            CASE WHEN "arranger" IS NULL OR "arranger" = ''
                 THEN NULL
                 ELSE string_to_array("arranger", ', ')
            END;
      END IF;
    END $$`)

    // Add composer, lyricist, recording_artist as text[] on note_sets
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'composer'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "composer" text[];
      END IF;
    END $$`)

    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'lyricist'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "lyricist" text[];
      END IF;
    END $$`)

    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'recording_artist'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "recording_artist" text[];
      END IF;
    END $$`)

    // Third-party ingest: external_* columns on note_sets + external_sessions table.
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'external_ingest_status') THEN
        CREATE TYPE "public"."external_ingest_status" AS ENUM('idle','running','failed','done');
      END IF;
    END $$`)

    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'external_id'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "external_id" text;
      END IF;
    END $$`)

    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'external_url'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "external_url" text;
      END IF;
    END $$`)

    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'external_ingested_at'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "external_ingested_at" timestamp with time zone;
      END IF;
    END $$`)

    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'external_ingest_status'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "external_ingest_status" "external_ingest_status" DEFAULT 'idle' NOT NULL;
      END IF;
    END $$`)

    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'external_ingest_error'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "external_ingest_error" jsonb;
      END IF;
    END $$`)

    await db.execute(sql`CREATE TABLE IF NOT EXISTS "external_sessions" (
      "org_id" text NOT NULL,
      "portal" text NOT NULL,
      "storage_state" jsonb NOT NULL,
      "captured_at" timestamp with time zone DEFAULT now() NOT NULL,
      "last_seen_valid_at" timestamp with time zone,
      CONSTRAINT "external_sessions_pkey" PRIMARY KEY ("org_id","portal")
    )`)
    // Marks a saved portal login in WorkOS Vault (lib/external/saved-login.ts).
    await db.execute(sql`ALTER TABLE "external_sessions" ADD COLUMN IF NOT EXISTS "login_email" text`)
    await db.execute(
      sql`ALTER TABLE "external_sessions" ADD COLUMN IF NOT EXISTS "login_saved_at" timestamp with time zone`,
    )

    // A bulk upload while it is checked or waits for an answer: one row per
    // org (lib/external/bulk-sync.ts).
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "external_bulk_syncs" (
      "org_id" text PRIMARY KEY NOT NULL,
      "run" jsonb NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL
    )`)

    // Per-stage pipeline timings — append-only diagnostic record, no FKs.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "stage_timings" (
      "id" text PRIMARY KEY NOT NULL,
      "stage" text NOT NULL,
      "note_set_id" text,
      "file_id" text,
      "page_number" integer,
      "duration_ms" integer NOT NULL,
      "success" boolean DEFAULT true NOT NULL,
      "detail" jsonb,
      "recorded_at" timestamp with time zone DEFAULT now() NOT NULL
    )`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "stage_timings_stage_idx" ON "stage_timings" ("stage")`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "stage_timings_note_set_idx" ON "stage_timings" ("note_set_id")`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "stage_timings_recorded_at_idx" ON "stage_timings" ("recorded_at")`)

    // Pull queue: claimed_at timestamp + a partial index for the atomic claim
    // query (lib/ingest-queue.ts). claimed_at marks when a drain worker took a
    // file, enabling the stale-claim sweep that reclaims crashed workers' files.
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'files' AND column_name = 'claimed_at'
      ) THEN
        ALTER TABLE "files" ADD COLUMN "claimed_at" timestamp with time zone;
      END IF;
    END $$`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "files_claim_idx" ON "files" ("note_set_id", "status", "claimed_at")`)
    // Idle workers look for queued pages across every note set every 10 s
    // (findQueuedNoteSets, lib/worker-loop.ts). Only queued rows are indexed,
    // so the lookup stays small however many pages were ever ingested.
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "files_queued_idx" ON "files" ("note_set_id") WHERE "status" IN ('pending', 'processing')`,
    )

    // Upload gate: a future timestamp here defers the note-set pipeline so it
    // can't fire on a partial set while a multi-file upload batch is still
    // landing pages. See note-set-ready.ts.
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'uploading_until'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "uploading_until" timestamp with time zone;
      END IF;
    END $$`)

    // Source-PDF fan-out: a PDF page row references the once-stored source
    // document (sourceId) + its page index so a worker can render/clean/OCR
    // that page on its own, instead of the web tier splitting the whole PDF up
    // front. See db/schema.ts (files) and lib/source-cache.ts.
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'files' AND column_name = 'source_id'
      ) THEN
        ALTER TABLE "files" ADD COLUMN "source_id" text;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'files' AND column_name = 'source_page_number'
      ) THEN
        ALTER TABLE "files" ADD COLUMN "source_page_number" integer;
      END IF;
    END $$`)

    // Email ingestion: one unguessable inbound address per org, plus the log of
    // every delivery that hit it (accepted or rejected). No foreign keys — a
    // delivery row outlives the note set it created, and an unknown address has
    // no org. See db/schema.ts (orgInboxes, emailDeliveries) and lib/org-inbox.ts.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "org_inboxes" (
      "org_id" text PRIMARY KEY,
      "token" text NOT NULL UNIQUE,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "rotated_at" timestamp with time zone
    )`)
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'email_delivery_status') THEN
        CREATE TYPE "public"."email_delivery_status" AS ENUM('accepted','rejected_unknown_address','rejected_sender','rejected_no_attachments','failed');
      END IF;
    END $$`)
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "email_deliveries" (
      "id" text PRIMARY KEY,
      "org_id" text,
      "to_address" text NOT NULL,
      "from_address" text NOT NULL,
      "subject" text,
      "message_id" text,
      "status" "email_delivery_status" NOT NULL,
      "reason" text,
      "note_set_id" text,
      "attachment_count" integer DEFAULT 0 NOT NULL,
      "received_at" timestamp with time zone DEFAULT now() NOT NULL
    )`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "email_deliveries_org_idx" ON "email_deliveries" ("org_id")`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "email_deliveries_received_at_idx" ON "email_deliveries" ("received_at")`)

    // Sender allowlist beyond WorkOS members, plus the held-attachment state
    // that lets an approval replay a refused delivery instead of demanding a
    // resend. See lib/allowed-senders.ts and lib/email-hold.ts.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "org_allowed_senders" (
      "org_id" text NOT NULL,
      "address" text NOT NULL,
      "added_at" timestamp with time zone DEFAULT now() NOT NULL,
      "added_by" text,
      CONSTRAINT "org_allowed_senders_org_id_address_pk" PRIMARY KEY("org_id","address")
    )`)
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'email_deliveries' AND column_name = 'held_until'
      ) THEN
        ALTER TABLE "email_deliveries" ADD COLUMN "held_until" timestamp with time zone;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'email_deliveries' AND column_name = 'held_files'
      ) THEN
        ALTER TABLE "email_deliveries" ADD COLUMN "held_files" jsonb;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'email_deliveries' AND column_name = 'share_links'
      ) THEN
        ALTER TABLE "email_deliveries" ADD COLUMN "share_links" jsonb;
      END IF;
    END $$`)
    // Mail whose attachments the sender's provider swapped for a cloud link.
    // Added separately from the CREATE TYPE above so deployments that already
    // have the enum gain the value too. See lib/email-share-links.ts.
    await db.execute(
      sql`ALTER TYPE "public"."email_delivery_status" ADD VALUE IF NOT EXISTS 'rejected_share_link'`,
    )

    // SFTP ingestion: one write-only login per org, one row per scanning
    // session, and each file uploaded into it. No foreign keys, like the email
    // tables. The partial unique index keeps at most one open batch per org,
    // so two files arriving at once converge on the same batch. See
    // db/schema.ts (sftpAccounts, ingestBatches) and lib/ingest-batch.ts.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "sftp_accounts" (
      "org_id" text PRIMARY KEY,
      "username" text NOT NULL UNIQUE,
      "password_hash" text NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "rotated_at" timestamp with time zone,
      "last_login_at" timestamp with time zone
    )`)
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ingest_batch_status') THEN
        CREATE TYPE "public"."ingest_batch_status" AS ENUM('open','closed','grouped');
      END IF;
    END $$`)
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "ingest_batches" (
      "id" text PRIMARY KEY,
      "org_id" text NOT NULL,
      "channel" text DEFAULT 'sftp' NOT NULL,
      "status" "ingest_batch_status" DEFAULT 'open' NOT NULL,
      "quiet_at" timestamp with time zone NOT NULL,
      "staging_note_set_id" text NOT NULL,
      "closed_at" timestamp with time zone,
      "grouped_at" timestamp with time zone,
      "notified_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "ingest_batches_org_idx" ON "ingest_batches" ("org_id")`)
    await db.execute(
      sql`CREATE UNIQUE INDEX IF NOT EXISTS "ingest_batches_one_open_sftp_per_org" ON "ingest_batches" ("org_id") WHERE "status" = 'open' AND "channel" = 'sftp'`,
    )
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "ingest_batch_documents" (
      "id" text PRIMARY KEY,
      "batch_id" text NOT NULL,
      "name" text NOT NULL,
      "size" integer DEFAULT 0 NOT NULL,
      "sort_start" integer NOT NULL,
      "received_at" timestamp with time zone DEFAULT now() NOT NULL
    )`)
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "ingest_batch_documents_batch_idx" ON "ingest_batch_documents" ("batch_id")`,
    )
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'ingest_batch_id'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "ingest_batch_id" text;
      END IF;
    END $$`)
    // Batch grouping across channels: the title it matched on, the "Trenger
    // tilsyn" review state, and when pages were last added to a set.
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "ingest_title" text`)
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "review_reason" text`)
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "review_candidates" jsonb`)
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "pages_added_at" timestamp with time zone`,
    )
    await db.execute(sql`ALTER TABLE "ingest_batches" ADD COLUMN IF NOT EXISTS "title_hint" text`)
    await db.execute(sql`ALTER TABLE "ingest_batches" ADD COLUMN IF NOT EXISTS "outcome" jsonb`)
    // Pages grouping could not place stay in the staging set (docs/spec.md,
    // *Batch ingestion* → *Unsorted pages*).
    await db.execute(
      sql`ALTER TABLE "ingest_batches" ADD COLUMN IF NOT EXISTS "unsorted_pages" integer NOT NULL DEFAULT 0`,
    )
    // The files view (docs/spec.md, *Batch ingestion* → *The files view*):
    // each page row remembers the uploaded file it came from, and a set
    // remembers when a member last opened it ("Ny" markers).
    await db.execute(sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "batch_document_id" text`)
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "files_batch_document_idx" ON "files" ("batch_document_id")`,
    )
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "last_opened_at" timestamp with time zone`,
    )

    // Note set status (docs/spec.md, *Note set status*): the stored gist of
    // the last voice validation. The set's sign-off (`approved_at`,
    // `approved_by`) was dropped; no code reads those columns any more. They
    // are dropped from the database in a later release, once no machine runs
    // code that still selects them (a rolling deploy keeps old ones a while).
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "voice_summary" jsonb`)

    // The once-per-set look for the same song after analysis
    // (lib/note-set-duplicates.ts).
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "duplicate_checked_at" timestamp with time zone`,
    )

    // Parts the last sync left out because the portal lacks their voice
    // (lib/external/styreportalen/portal-sink.ts).
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "external_ingest_warnings" jsonb`,
    )

    // What earlier syncs uploaded, per part, so a re-sync sends only the
    // difference (lib/external/styreportalen/notefil-plan.ts).
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "external_parts" jsonb`)

    // Whether Notegruva made the portal entry, so a sync only marks its own
    // entries "not complete" (lib/external/styreportalen/complete-flag.ts).
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "external_entry_created" boolean`,
    )

    // The staging area (docs/spec.md, *Unsorted pages*): pages a person moved
    // out of a set wait in a "moved" batch that remembers where they were.
    await db.execute(
      sql`ALTER TABLE "ingest_batches" ADD COLUMN IF NOT EXISTS "moved_from_note_set_id" text`,
    )

    // The server-side sync queue (lib/external/sync-queue.ts): a confirmed
    // upload waits as `queued` and a server runs it, so the director can
    // close the page.
    await db.execute(sql`ALTER TYPE "external_ingest_status" ADD VALUE IF NOT EXISTS 'queued'`)
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "external_sync_request" jsonb`,
    )
    // The check before an upload, kept on the set so the director can leave
    // the page while it runs or waits for their answer (lib/external/sync-check.ts).
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "external_sync_check" jsonb`,
    )
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "external_ingest_queued_at" timestamp with time zone`,
    )
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "external_ingest_run_id" text`,
    )
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "external_ingest_heartbeat_at" timestamp with time zone`,
    )
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "external_ingest_progress" jsonb`,
    )

    // A set that looks like more than one piece: the suggested split and
    // its dismissal (lib/split-suggestion.ts, run-analyze.ts).
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "split_suggestion" jsonb`)
    await db.execute(
      sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "split_suggestion_dismissed_at" timestamp with time zone`,
    )

    // "Trenger ny skann" on a page (lib/rescan.ts): who asked for a rescan
    // and when. Read by the set's page and the /ny-skann list.
    await db.execute(
      sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "rescan_requested_at" timestamp with time zone`,
    )
    await db.execute(sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "rescan_requested_by" text`)
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "files_rescan_requested_idx" ON "files" ("rescan_requested_at")`,
    )

    // Renamed voices (lib/voice-names.ts) and the log of every rename, read
    // to find where the parser named a voice wrong.
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "voice_names" jsonb`)
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "voice_name_corrections" (
      "id" text PRIMARY KEY,
      "org_id" text NOT NULL,
      "note_set_id" text NOT NULL,
      "voice_id" text NOT NULL,
      "instrument" jsonb NOT NULL,
      "detected_name" text NOT NULL,
      "overview_raw" text,
      "previous_name" text NOT NULL,
      "new_name" text,
      "changed_by" text,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )`)
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "voice_name_corrections_created_at_idx" ON "voice_name_corrections" ("created_at")`,
    )
    // A rename that merged the voice into another one (lib/voice-rename.ts).
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "merged_voices" jsonb`)
    await db.execute(sql`ALTER TABLE "voice_name_corrections" ADD COLUMN IF NOT EXISTS "merged_into" text`)
    // "Ny stemme" (lib/voice-create.ts) logs each voice a person made by hand
    // to the same table: what the name became and the page's top OCR lines.
    await db.execute(sql`ALTER TABLE "voice_name_corrections" ADD COLUMN IF NOT EXISTS "created_as" text`)
    await db.execute(sql`ALTER TABLE "voice_name_corrections" ADD COLUMN IF NOT EXISTS "page_text" text`)
    // The log stores no member identity (docs/spec.md, *Renamed voices*). The app
    // no longer writes `changed_by`; clear what older versions wrote. Runs at
    // every boot, so a rename an old machine logs during a deploy is cleared
    // too. The column itself is dropped in a later change, once no running
    // machine can still write it.
    await db.execute(sql`UPDATE "voice_name_corrections" SET "changed_by" = NULL WHERE "changed_by" IS NOT NULL`)

    // Every manual action on a note set or its pages (lib/manual-actions.ts),
    // kept to find what the pipeline could do for people.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "manual_actions" (
      "id" text PRIMARY KEY,
      "org_id" text NOT NULL,
      "note_set_id" text NOT NULL,
      "action" text NOT NULL,
      "file_ids" jsonb,
      "before" jsonb,
      "after" jsonb,
      "machine" jsonb,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )`)
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "manual_actions_created_at_idx" ON "manual_actions" ("created_at")`,
    )
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "manual_actions_note_set_idx" ON "manual_actions" ("note_set_id")`,
    )

    // Which of the title and credits a member typed, so a re-analysis leaves
    // them alone (lib/typed-metadata.ts). When the column is made, fields typed
    // before it existed are marked from the log above, if the typed value still
    // stands. Once only.
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'note_sets' AND column_name = 'typed_fields'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "typed_fields" jsonb;
        WITH edits AS (
          SELECT DISTINCT ON (m."note_set_id", e.key) m."note_set_id", e.key, e.value
          FROM "manual_actions" m, jsonb_each(m."after") e
          WHERE m."action" = 'set.metadata.edit'
          ORDER BY m."note_set_id", e.key, m."created_at" DESC
        ), typed AS (
          SELECT n."id", jsonb_agg(e.key) AS fields
          FROM "note_sets" n JOIN edits e ON e."note_set_id" = n."id"
          WHERE e.value = CASE e.key
            WHEN 'title' THEN to_jsonb(nullif(n."title", ''))
            WHEN 'composer' THEN to_jsonb(n."composer")
            WHEN 'lyricist' THEN to_jsonb(n."lyricist")
            WHEN 'arranger' THEN to_jsonb(n."arranger")
            WHEN 'recordingArtist' THEN to_jsonb(n."recording_artist")
          END
          GROUP BY n."id"
        )
        UPDATE "note_sets" n SET "typed_fields" = typed.fields FROM typed WHERE typed."id" = n."id";
      END IF;
    END $$`)

    // "Ikke her" on a suggested place for an unsorted page
    // (lib/staging-suggestions.ts).
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "staging_suggestion_dismissals" (
      "file_id" text NOT NULL REFERENCES "files"("id") ON DELETE CASCADE,
      "note_set_id" text NOT NULL REFERENCES "note_sets"("id") ON DELETE CASCADE,
      "org_id" text NOT NULL,
      "dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
      PRIMARY KEY ("file_id", "note_set_id")
    )`)
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "staging_suggestion_dismissals_org_idx" ON "staging_suggestion_dismissals" ("org_id")`,
    )

    // A confirmed order becomes one version, scoped to the owning set.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS studio_versions (
      id text PRIMARY KEY,
      set_id text NOT NULL REFERENCES note_sets(id) ON DELETE CASCADE,
      voice text NOT NULL,
      name text NOT NULL,
      source text NOT NULL,
      pages jsonb NOT NULL DEFAULT '[]',
      status text NOT NULL DEFAULT 'ready',
      reason text,
      bars integer,
      progress integer NOT NULL DEFAULT 0,
      cost double precision,
      details jsonb NOT NULL DEFAULT '[]',
      xml text,
      approved boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      touched_at timestamptz NOT NULL DEFAULT now()
    );`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS studio_set ON studio_versions(set_id, created_at);`)
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS studio_pending ON studio_versions(set_id,voice) WHERE status IN ('queued','reading');`)
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS studio_selected ON studio_versions(set_id,voice) WHERE approved;`)

    // Matching by music: the pages the OMR service is to read
    // (lib/omr-jobs.ts) and what the music said (lib/music-pass.ts).
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "omr_jobs" (
      "file_id" text PRIMARY KEY NOT NULL REFERENCES "files"("id") ON DELETE CASCADE,
      "batch_id" text NOT NULL,
      "status" text DEFAULT 'pending' NOT NULL,
      "claimed_at" timestamp with time zone,
      "attempts" integer DEFAULT 0 NOT NULL,
      "error" text,
      "scored_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "omr_jobs_batch_idx" ON "omr_jobs" ("batch_id")`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "omr_jobs_status_idx" ON "omr_jobs" ("status")`)
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "music_matches" (
      "file_id" text PRIMARY KEY NOT NULL REFERENCES "files"("id") ON DELETE CASCADE,
      "note_set_id" text NOT NULL REFERENCES "note_sets"("id") ON DELETE CASCADE,
      "org_id" text NOT NULL,
      "score" double precision NOT NULL,
      "next_note_set_id" text REFERENCES "note_sets"("id") ON DELETE SET NULL,
      "next_score" double precision,
      "placed_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    )`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "music_matches_org_idx" ON "music_matches" ("org_id")`)
    await db.execute(
      sql`CREATE INDEX IF NOT EXISTS "music_matches_note_set_idx" ON "music_matches" ("note_set_id")`,
    )

    await db.execute(sql`CREATE TABLE IF NOT EXISTS "note_exports" (
      "id" text PRIMARY KEY,
      "note_set_id" text NOT NULL REFERENCES "note_sets"("id") ON DELETE CASCADE,
      "org_id" text NOT NULL,
      "format" text NOT NULL,
      "part" text,
      "revision" text NOT NULL,
      "status" text NOT NULL DEFAULT 'pending',
      "blob_id" text,
      "expires_at" timestamptz NOT NULL
    )`)

    // Pages gathered by a line of text, for "Angre" (lib/text-gather.ts).
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "page_gathers" (
      "id" text PRIMARY KEY NOT NULL,
      "org_id" text NOT NULL,
      "note_set_id" text NOT NULL REFERENCES "note_sets"("id") ON DELETE CASCADE,
      "texts" jsonb NOT NULL,
      "pages" jsonb NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "undone_at" timestamp with time zone
    )`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "page_gathers_note_set_idx" ON "page_gathers" ("note_set_id")`)
    await db.execute(sql`CREATE INDEX IF NOT EXISTS "page_gathers_org_idx" ON "page_gathers" ("org_id")`)

    // "Godkjent" on a page (lib/page-verdict.ts): who approved it and when.
    await db.execute(
      sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "page_approved_at" timestamp with time zone`,
    )
    await db.execute(sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "page_approved_by" text`)

    // Who decided a page is ignored (lib/detect-ignored.ts). The pipeline only
    // ever ignores blank pages, so an ignored page that is not blank was a member.
    await db.execute(
      sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "ignored_source" "assignment_source"`,
    )
    await db.execute(
      sql`UPDATE "files" SET "ignored_source" = 'manual'
          WHERE "ignored_at" IS NOT NULL AND "ignored_source" IS NULL
            AND COALESCE(("clean_analysis"->>'isBlank')::boolean, false) = false`,
    )

    // How long a page's original scan stays available (lib/original-scan.ts).
    await db.execute(
      sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "original_expires_at" timestamp with time zone`,
    )

    // How often a page's worker died with it; caps the retries (lib/ingest-queue.ts).
    await db.execute(
      sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "stale_claims" integer DEFAULT 0 NOT NULL`,
    )

    // A page the scanner cut off, and the batch's early warning (lib/scan-cut.ts).
    await db.execute(sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "scan_cut" jsonb`)
    await db.execute(
      sql`ALTER TABLE "ingest_batches" ADD COLUMN IF NOT EXISTS "scan_cut_warned_at" timestamp with time zone`,
    )

    // When a person took a page off its voice (lib/voice-unassigned.ts): a scan
    // of the page made later replaces it, a copy that was there already does not.
    await db.execute(
      sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "voice_unassigned_at" timestamp with time zone`,
    )

    // A page whose image was edited by hand since the set's last analysis
    // (lib/image-edits.ts).
    await db.execute(
      sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "image_edited_at" timestamp with time zone`,
    )

    // How a re-run by hand has the worker read the page again
    // (lib/rerun-pages.ts).
    await db.execute(sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "rerun_mode" text`)

    // The scan a replaced page gave its place and hand-set voice to, so a
    // re-run does not hand them over a second time (lib/run-dedupe.ts).
    await db.execute(sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "handed_over_to_id" text`)

    // The lightbox's screen-size copy of the cleaned page (lib/process-and-store.ts,
    // storeDisplayImage); null until made.
    await db.execute(sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "display_blob_url" text`)

    // Pencil strokes on the page as scanned, so a clean copy of a page wins
    // over one written on (lib/process-and-store.ts, lib/dedupe-inputs.ts).
    await db.execute(sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "pencil_marks" integer`)

    // Two voices of a set that stray pages are compared with by music, and
    // what the sweep has left to do for them (lib/music-reference.ts).
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "music_reference" jsonb`)
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "music_reference_step" text`)

    // When the set last got a finished analysis (lib/set-draft.ts). A set that
    // was analyzed before the column existed counts from the end of that run.
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "analyzed_at" timestamp with time zone`)
    await db.execute(sql`UPDATE "note_sets" SET "analyzed_at" = "updated_at"
      WHERE "analyzed_at" IS NULL AND "pipeline_status" = 'done'`)

    // The set another edition of the same song was split from (lib/edition-split.ts).
    await db.execute(sql`ALTER TABLE "note_sets" ADD COLUMN IF NOT EXISTS "edition_of_note_set_id" text
      REFERENCES "note_sets"("id") ON DELETE SET NULL`)

    // The version of a page a member picked with "Bruk denne" (lib/page-review.ts).
    await db.execute(sql`ALTER TABLE "files" ADD COLUMN IF NOT EXISTS "version_picked_at" timestamp with time zone`)

    // A page of the full score, apart from the instrument list (`overview`):
    // docs/spec.md, *Score pages and instrument lists*.
    await db.execute(sql`ALTER TYPE "page_category" ADD VALUE IF NOT EXISTS 'score'`)

    // How many note sets each org has ever made; a demo org's limit is
    // checked against it (lib/org-plan.ts).
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "org_usage" (
      "org_id" text PRIMARY KEY,
      "note_sets_created" integer DEFAULT 0 NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL
    )`)

    // How many bytes each org has in storage, counted once a day
    // (lib/metrics/storage-usage.ts).
    await db.execute(sql`CREATE TABLE IF NOT EXISTS "storage_usage" (
      "day" text NOT NULL,
      "org_id" text NOT NULL,
      "bytes" bigint NOT NULL,
      PRIMARY KEY ("day", "org_id")
    )`)

    // Org attribution: note sets are stamped with the WorkOS organization of
    // the session that created them (lib/auth.ts getOrgId) and every read/write
    // is org-scoped (lib/note-set-access.ts). NOT NULL — the column is added on
    // an empty table (legacy rows are wiped, never backfilled).
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'note_sets' AND column_name = 'org_id'
      ) THEN
        ALTER TABLE "note_sets" ADD COLUMN "org_id" text NOT NULL;
      END IF;
    END $$`)
    // Preserve existing corrections only when the recorded title still matches.
    await db.execute(sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'note_sets' AND column_name = 'title_manual') THEN
        ALTER TABLE note_sets ADD COLUMN IF NOT EXISTS title_manual boolean NOT NULL DEFAULT false;
        UPDATE note_sets s SET title_manual = true
        WHERE btrim(s.title) <> '' AND s.title = (
          SELECT m."after"->>'title' FROM manual_actions m
          WHERE m.note_set_id = s.id AND m.org_id = s.org_id
            AND m.action = 'set.metadata.edit' AND m."after" ? 'title'
          ORDER BY m.created_at DESC LIMIT 1
        );
      END IF;
    END $$`)
}
