import pg from "pg"
import { drizzle } from "drizzle-orm/node-postgres"
import { sql } from "drizzle-orm"
import * as schema from "../db/schema.js"
import { files, noteSets, stageRuns } from "../db/schema.js"
import { __setDbForTests } from "../db/index.js"
import { createId } from "../lib/ids.js"

/** True when the global setup provisioned a database for this run. */
export const hasTestDb = Boolean(process.env.TEST_DATABASE_URL)

type TestDb = ReturnType<typeof drizzle<typeof schema>>

let pool: pg.Pool | null = null
let testDb: TestDb | null = null

/**
 * Connect to the harness database and inject the connection into `@/db` so the
 * real app query layer (claimNextFile, drainQueue, …) runs against it. A Pool
 * (not a single Client) is used so concurrent claims acquire separate
 * connections — the only way to exercise FOR UPDATE SKIP LOCKED contention.
 */
export function connectTestDb(): TestDb {
  if (!process.env.TEST_DATABASE_URL) {
    throw new Error("TEST_DATABASE_URL is not set — call only when hasTestDb is true")
  }
  if (!testDb) {
    pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 16 })
    testDb = drizzle(pool, { schema })
    __setDbForTests(testDb)
  }
  return testDb
}

export async function disconnectTestDb(): Promise<void> {
  await pool?.end()
  pool = null
  testDb = null
}

/** Wipe all queue-related rows between tests. */
export async function resetDb(): Promise<void> {
  const db = connectTestDb()
  await db.execute(
    sql`TRUNCATE TABLE "stage_runs", "files", "note_sets", "ingest_batches", "ingest_batch_documents", "sftp_accounts", "org_usage", "external_sessions", "external_bulk_syncs", "voice_name_corrections", "manual_actions", "staging_suggestion_dismissals", "omr_jobs", "music_matches", "page_gathers", "storage_usage", "stage_timings" RESTART IDENTITY CASCADE`,
  )
}

export async function seedNoteSet(
  overrides: Partial<typeof noteSets.$inferInsert> = {},
): Promise<string> {
  const db = connectTestDb()
  const id = overrides.id ?? createId()
  // org_id is NOT NULL; default to a fixed test org so callers that don't care
  // about tenancy stay terse, while cross-org tests override it.
  await db.insert(noteSets).values({ orgId: "test-org", ...overrides, id })
  return id
}

export interface SeedFileOptions {
  noteSetId: string
  status?: typeof files.$inferInsert.status
  sortOrder?: number
  claimedAt?: Date | null
  /** Times a worker already took this page over from a stale claim. */
  staleClaims?: number
  cleanedBlobUrl?: string | null
  cleanAnalysis?: unknown
  originalName?: string
  /** Source-PDF fan-out: render this page of the shared source on claim. */
  sourceId?: string | null
  sourcePageNumber?: number | null
  /** When true, also create the file's stage_runs (orient/clean/extract). */
  withStages?: boolean
}

/** Insert one file (and optionally its stage_runs) and return its id. */
export async function seedFile(opts: SeedFileOptions): Promise<string> {
  const db = connectTestDb()
  const id = createId()
  await db.insert(files).values({
    id,
    noteSetId: opts.noteSetId,
    originalName: opts.originalName ?? `${id}.png`,
    mimeType: "image/png",
    fileSize: 1,
    status: opts.status ?? "pending",
    sortOrder: opts.sortOrder ?? 0,
    claimedAt: opts.claimedAt ?? null,
    staleClaims: opts.staleClaims ?? 0,
    cleanedBlobUrl: opts.cleanedBlobUrl ?? null,
    cleanAnalysis: opts.cleanAnalysis ?? null,
    sourceId: opts.sourceId ?? null,
    sourcePageNumber: opts.sourcePageNumber ?? null,
  })
  if (opts.withStages) {
    for (const stage of ["orient", "clean", "extract"]) {
      await db.insert(stageRuns).values({
        id: createId(),
        stage,
        fileId: id,
        noteSetId: opts.noteSetId,
        status: "pending",
      })
    }
  }
  return id
}
