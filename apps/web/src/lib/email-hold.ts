/**
 * Parking attachments from a sender we haven't approved yet.
 *
 * Without this, approving a sender is a hollow gesture: their mail was already
 * bounced and the files are gone, so they have to send everything again. So on
 * a `rejected_sender` delivery we keep the usable attachments for a while, and
 * approving the sender replays them into real note sets.
 *
 * This deliberately stores files from someone we have *not* trusted, so it is
 * bounded on every axis:
 *
 *  - only when the `+token` resolved to a real org — the sender knew a valid,
 *    unguessable address, so this is not open to the anonymous internet;
 *  - `HOLD_MAX_BYTES` per delivery and `HOLD_MAX_DELIVERIES` outstanding per
 *    org, so a flood cannot fill storage; over the cap we still reject, we
 *    just don't keep anything;
 *  - `HOLD_TTL_MS`, after which the blobs are purged and the delivery becomes
 *    an ordinary log row.
 *
 * There is no scheduler in this app, so purging is lazy: every new hold and
 * every settings-page load sweeps the org's expired holds.
 */
import { db } from "@/db/index"
import { emailDeliveries } from "@/db/schema"
import { and, eq, isNotNull, lt, sql } from "drizzle-orm"
import { createId } from "@/lib/ids"
import { getStorage, getDefaultStorageMode } from "@/lib/storage"
import type { BlobStorage } from "@/lib/storage"

/** How long a held delivery stays replayable. */
export const HOLD_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** Total attachment bytes we will park for one delivery. */
const HOLD_MAX_BYTES = 25 * 1024 * 1024

/** Outstanding held deliveries per org. */
const HOLD_MAX_DELIVERIES = 5

/** One parked attachment. The real name/type live here, not in the blob key. */
export interface HeldFile {
  blobId: string
  name: string
  mimeType: string
  size: number
}

/** Narrow unknown JSON from the delivery row into HeldFile[]. */
export function parseHeldFiles(value: unknown): HeldFile[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is HeldFile => {
    if (entry === null || typeof entry !== "object") return false
    const f = entry as Record<string, unknown>
    return (
      typeof f.blobId === "string" &&
      typeof f.name === "string" &&
      typeof f.mimeType === "string" &&
      typeof f.size === "number"
    )
  })
}

/**
 * Delete the blobs behind a set of held files. Never throws — a hold whose
 * blobs are already gone must still be clearable from the row.
 */
async function dropBlobs(storage: BlobStorage, held: HeldFile[]): Promise<void> {
  if (held.length === 0) return
  try {
    await storage.deleteByUrls(held.map((f) => storage.getUrl(f.blobId, "email-hold")))
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error"
    console.error(`[email] could not delete held blobs: ${message}`)
  }
}

/**
 * Purge the org's expired holds: delete the blobs and clear the columns, so
 * the row survives as history while the files do not. Lazy, called from the
 * settings page and before each new hold.
 */
export async function purgeExpiredHolds(orgId: string): Promise<void> {
  const expired = await db
    .select({ id: emailDeliveries.id, heldFiles: emailDeliveries.heldFiles })
    .from(emailDeliveries)
    .where(
      and(
        eq(emailDeliveries.orgId, orgId),
        isNotNull(emailDeliveries.heldUntil),
        lt(emailDeliveries.heldUntil, new Date()),
      ),
    )
  if (expired.length === 0) return

  const storage = getStorage(getDefaultStorageMode())
  for (const row of expired) {
    await dropBlobs(storage, parseHeldFiles(row.heldFiles))
    await db
      .update(emailDeliveries)
      .set({ heldUntil: null, heldFiles: null })
      .where(eq(emailDeliveries.id, row.id))
  }
}

/** Held deliveries still inside their TTL for this org. */
async function countActiveHolds(orgId: string): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(emailDeliveries)
    .where(
      and(
        eq(emailDeliveries.orgId, orgId),
        isNotNull(emailDeliveries.heldUntil),
        sql`${emailDeliveries.heldUntil} > now()`,
      ),
    )
  return rows[0]?.count ?? 0
}

export interface HoldResult {
  held: HeldFile[]
  /** Why nothing was kept, when `held` is empty but files were offered. */
  skipped: "over-size" | "over-quota" | null
}

/**
 * Park an unapproved sender's attachments. Returns what was kept so the caller
 * can record it on the delivery row; on any cap breach it keeps nothing rather
 * than a confusing partial set.
 */
export async function holdAttachments(
  orgId: string,
  files: { name: string; mimeType: string; buffer: Buffer }[],
): Promise<HoldResult> {
  if (files.length === 0) return { held: [], skipped: null }

  await purgeExpiredHolds(orgId)

  const total = files.reduce((sum, f) => sum + f.buffer.length, 0)
  if (total > HOLD_MAX_BYTES) return { held: [], skipped: "over-size" }
  if ((await countActiveHolds(orgId)) >= HOLD_MAX_DELIVERIES) {
    return { held: [], skipped: "over-quota" }
  }

  const storage = getStorage(getDefaultStorageMode())
  const held: HeldFile[] = []
  try {
    for (const file of files) {
      const blobId = createId()
      await storage.upload(blobId, "email-hold", file.buffer)
      held.push({
        blobId,
        name: file.name,
        mimeType: file.mimeType,
        size: file.buffer.length,
      })
    }
  } catch (error) {
    // A partial hold would replay an incomplete note set, which is worse than
    // asking the sender to resend — so unwind and keep nothing.
    const message = error instanceof Error ? error.message : "Unknown error"
    console.error(`[email] hold failed, discarding partial: ${message}`)
    await dropBlobs(storage, held)
    return { held: [], skipped: null }
  }
  return { held, skipped: null }
}

/** Read a held attachment back for replay. */
export async function readHeldFile(file: HeldFile): Promise<Buffer> {
  return getStorage(getDefaultStorageMode()).read(file.blobId, "email-hold")
}

/** Drop a delivery's held blobs and clear its hold columns (after replay). */
export async function releaseHold(deliveryId: string, held: HeldFile[]): Promise<void> {
  await dropBlobs(getStorage(getDefaultStorageMode()), held)
  await db
    .update(emailDeliveries)
    .set({ heldUntil: null, heldFiles: null })
    .where(eq(emailDeliveries.id, deliveryId))
}
