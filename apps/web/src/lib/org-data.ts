/**
 * Everything one organization has in our own storage, for deleting a band's
 * data 3 months after it stops (docs/spec.md, *Deleting an organization*;
 * run by `pnpm ops delete-org`, `ops/commands/delete-org.ts`).
 *
 * A new org-scoped table must be added to `ORG_ROW_SETS`, or its rows outlive
 * the org. `org-data.test.ts` fails when a table in the schema is in neither
 * that list nor `NOT_ORG_DATA`.
 */
import { sql, type SQL } from "drizzle-orm"
import { db, rowsOf } from "@/db/index"
import { parseHeldFiles } from "@/lib/email-hold"
import type { BlobCategory } from "@/lib/storage/types"

/** One table's rows of the org: how to find them. */
export interface OrgRowSet {
  table: string
  /** The `where` clause, with the org id as `$org`. */
  where: (orgId: string) => SQL
}

const orgSets = (orgId: string) => sql`(select id from note_sets where org_id = ${orgId})`
const orgFiles = (orgId: string) =>
  sql`(select f.id from files f join note_sets ns on ns.id = f.note_set_id where ns.org_id = ${orgId})`
const byOrg = (table: string): OrgRowSet => ({ table, where: (orgId) => sql`org_id = ${orgId}` })

/**
 * Every table with rows of an org, in the order they can be deleted: rows that
 * point at a file or a note set (by a foreign key, or loosely and found only
 * through it) come before the file and the set.
 */
export const ORG_ROW_SETS: readonly OrgRowSet[] = [
  byOrg("staging_suggestion_dismissals"),
  byOrg("page_gathers"),
  byOrg("note_exports"),
  {
    table: "stage_runs",
    where: (orgId) => sql`note_set_id in ${orgSets(orgId)} or file_id in ${orgFiles(orgId)}`,
  },
  {
    // No org_id and no foreign key: found through the org's sets and pages.
    table: "stage_timings",
    where: (orgId) => sql`note_set_id in ${orgSets(orgId)} or file_id in ${orgFiles(orgId)}`,
  },
  // Reading music: the pages queued or read, and what the music said.
  { table: "omr_jobs", where: (orgId) => sql`file_id in ${orgFiles(orgId)}` },
  byOrg("music_matches"),
  { table: "studio_versions", where: (orgId) => sql`set_id in ${orgSets(orgId)}` },
  { table: "files", where: (orgId) => sql`note_set_id in ${orgSets(orgId)}` },
  byOrg("note_sets"),
  {
    table: "ingest_batch_documents",
    where: (orgId) => sql`batch_id in (select id from ingest_batches where org_id = ${orgId})`,
  },
  byOrg("ingest_batches"),
  byOrg("voice_name_corrections"),
  byOrg("manual_actions"),
  byOrg("external_sessions"),
  byOrg("external_bulk_syncs"),
  byOrg("org_inboxes"),
  byOrg("email_deliveries"),
  byOrg("org_allowed_senders"),
  byOrg("sftp_accounts"),
  byOrg("org_usage"),
  byOrg("storage_usage"),
]

/** Tables that hold no org's data. */
export const NOT_ORG_DATA: readonly string[] = []

export type RowCounts = Array<{ table: string; rows: number }>

/** How many rows of each table belong to the org. */
export async function countOrgRows(orgId: string): Promise<RowCounts> {
  const counts: RowCounts = []
  for (const set of ORG_ROW_SETS) {
    const [row] = rowsOf<{ n: number }>(
      await db.execute(sql`select count(*)::int as n from ${sql.raw(set.table)} where ${set.where(orgId)}`),
    )
    counts.push({ table: set.table, rows: row?.n ?? 0 })
  }
  return counts
}

/** Deletes every row of the org, in one transaction. Returns what went. */
export async function deleteOrgRows(orgId: string): Promise<RowCounts> {
  return db.transaction(async (tx) => {
    const counts: RowCounts = []
    for (const set of ORG_ROW_SETS) {
      const result = await tx.execute(sql`delete from ${sql.raw(set.table)} where ${set.where(orgId)}`)
      counts.push({ table: set.table, rows: result.rowCount ?? 0 })
    }
    return counts
  })
}

/** Why deleting the org now would pull rows from under running work, or null. */
export async function orgBusyReason(orgId: string): Promise<string | null> {
  const [row] = rowsOf<{ batches: number; syncs: number; readings: number }>(
    await db.execute(sql`
      select
        (select count(*)::int from ingest_batches where org_id = ${orgId} and status <> 'grouped') as batches,
        (select count(*)::int from note_sets where org_id = ${orgId}
          and external_ingest_status in ('queued', 'running')) as syncs,
        (select count(*)::int from studio_versions where set_id in ${orgSets(orgId)}
          and status in ('queued', 'reading')) as readings
    `),
  )
  const reasons: string[] = []
  if (row?.batches) reasons.push(`${row.batches} batch(es) not yet grouped`)
  if (row?.syncs) reasons.push(`${row.syncs} note set(s) queued or uploading to the archive`)
  if (row?.readings) reasons.push(`${row.readings} Notestudio reading(s) in progress`)
  return reasons.length > 0 ? reasons.join(", ") : null
}

/** The ids the org's blobs are keyed by, per kind of key. */
export interface OrgBlobIds {
  /** Page ids: the per-page categories. */
  files: Set<string>
  downloads: Set<string>
  /** Source-PDF ids: `source`. */
  sources: Set<string>
  /** Held email attachments: `email-hold`. */
  held: Set<string>
}

const PAGE_CATEGORIES: ReadonlySet<BlobCategory> = new Set<BlobCategory>([
  "raw",
  "original",
  "raw-preview",
  "cleaned",
  "preview",
  "display",
  "bars",
])

/** Reads the ids of the org's blobs from its rows. */
export async function readOrgBlobIds(orgId: string): Promise<OrgBlobIds> {
  const pages = rowsOf<{ id: string; source_id: string | null }>(
    await db.execute(sql`
      select f.id, f.source_id from files f join note_sets ns on ns.id = f.note_set_id where ns.org_id = ${orgId}
    `),
  )
  const holds = rowsOf<{ held_files: unknown }>(
    await db.execute(sql`select held_files from email_deliveries where org_id = ${orgId} and held_files is not null`),
  )
  const downloads = rowsOf<{ blob_id: string }>(
    await db.execute(sql`select blob_id from note_exports where org_id = ${orgId} and blob_id is not null`),
  )
  return {
    downloads: new Set(downloads.map(d => d.blob_id)),
    files: new Set(pages.map((p) => p.id)),
    sources: new Set(pages.flatMap((p) => (p.source_id ? [p.source_id] : []))),
    held: new Set(holds.flatMap((h) => parseHeldFiles(h.held_files).map((f) => f.blobId))),
  }
}

/**
 * The category of a bucket key that belongs to the org, or null. Keys are
 * `<prefix>/<category>/<id>.<ext>` (`S3BlobStorage.key`); a key of another
 * prefix (another environment) never matches.
 */
export function orgBlobCategory(key: string, prefix: string, ids: OrgBlobIds): BlobCategory | null {
  const parts = key.split("/")
  if (parts.length !== 3 || parts[0] !== prefix) return null
  const category = parts[1] as BlobCategory
  const id = parts[2].replace(/\.[^.]+$/, "")
  if (PAGE_CATEGORIES.has(category)) return ids.files.has(id) ? category : null
  if (category === "download") return ids.downloads.has(id) ? category : null
  if (category === "source") return ids.sources.has(id) ? category : null
  if (category === "email-hold") return ids.held.has(id) ? category : null
  return null
}
