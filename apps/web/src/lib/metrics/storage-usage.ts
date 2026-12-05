/**
 * How many bytes each org has in remote storage, counted once a day
 * (docs/spec.md, *Cost telemetry* → *Cost per org*). Listing the bucket takes
 * seconds and only shows today, so the count is stored: the *Kostnad* tab reads
 * it at once, and a past month keeps the size it had then.
 */
import { and, asc, desc, eq, gte, lt, lte, sql } from "drizzle-orm"
import { db, rowsOf } from "@/db/index"
import { storageUsage } from "@/db/schema"
import { logger } from "@/lib/log"
import { getDefaultStorageMode, getStorage, type BlobStorage } from "@/lib/storage"
import { osloDay, type CostWindow } from "./cost-window"

const log = logger("cost")

/** Bytes whose page is gone, or that never were a page (debug bundles). */
export const UNKNOWN_ORG = ""

/** Bytes by org, `UNKNOWN_ORG` included. */
export type StorageUse = Map<string, number>

/** Counts what the bucket holds now. Null when the storage can not be listed. */
export async function measureStorage(storage: BlobStorage): Promise<StorageUse | null> {
  if (!storage.listBlobs) return null
  const blobs = await storage.listBlobs()
  const owners = new Map(
    rowsOf<{ id: string; org_id: string }>(
      await db.execute(sql`
        select f.id, ns.org_id from files f join note_sets ns on ns.id = f.note_set_id
        union all
        select f.source_id as id, min(ns.org_id) from files f join note_sets ns on ns.id = f.note_set_id
        where f.source_id is not null group by f.source_id
      `),
    ).map((r) => [r.id, r.org_id]),
  )
  const use: StorageUse = new Map()
  for (const { id, bytes } of blobs) {
    const orgId = owners.get(id) ?? UNKNOWN_ORG
    use.set(orgId, (use.get(orgId) ?? 0) + bytes)
  }
  return use
}

let lastTriedDay = ""

/**
 * Stores today's count. Runs on the gateway's tick, at most once a day per
 * machine, and not when another machine has done it. Never throws: a failure
 * waits for the next day, and the days around it stand in.
 */
export async function snapshotStorage(
  now: Date = new Date(),
  storage: BlobStorage = getStorage(getDefaultStorageMode()),
): Promise<boolean> {
  const day = osloDay(now)
  if (day === lastTriedDay) return false
  lastTriedDay = day
  try {
    const done = await db.select({ day: storageUsage.day }).from(storageUsage).where(eq(storageUsage.day, day)).limit(1)
    if (done.length > 0) return false
    const use = await measureStorage(storage)
    if (!use || use.size === 0) return false
    await db
      .insert(storageUsage)
      .values([...use].map(([orgId, bytes]) => ({ day, orgId, bytes })))
      .onConflictDoNothing()
    return true
  } catch (err) {
    log.warn("could not count the storage", { error: err instanceof Error ? err.message : String(err) })
    return false
  }
}

/**
 * The average size over the window's counted days. With no count in it, the
 * nearest one: the last before it, else the first after. Null before the first
 * count ever.
 */
export async function readStorageUse(window: CostWindow): Promise<StorageUse | null> {
  const from = osloDay(window.from)
  const to = osloDay(new Date(window.to.getTime() - 1))
  const inWindow = await db
    .select()
    .from(storageUsage)
    .where(and(gte(storageUsage.day, from), lte(storageUsage.day, to)))
  if (inWindow.length > 0) {
    const days = new Set(inWindow.map((r) => r.day)).size
    const use: StorageUse = new Map()
    for (const r of inWindow) use.set(r.orgId, (use.get(r.orgId) ?? 0) + r.bytes / days)
    return use
  }
  const [before] = await db
    .select({ day: storageUsage.day })
    .from(storageUsage)
    .where(lt(storageUsage.day, from))
    .orderBy(desc(storageUsage.day))
    .limit(1)
  const [nearest] = before
    ? [before]
    : await db.select({ day: storageUsage.day }).from(storageUsage).orderBy(asc(storageUsage.day)).limit(1)
  if (!nearest) return null
  const rows = await db.select().from(storageUsage).where(eq(storageUsage.day, nearest.day))
  return new Map(rows.map((r) => [r.orgId, r.bytes]))
}
