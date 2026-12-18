import { randomUUID } from "node:crypto"
import { and, eq, gt, lt, sql } from "drizzle-orm"
import { db } from "@/db"
import { noteExports } from "@/db/schema"
import { holdBusy } from "./process-busy"
import { getDefaultStorageMode, getStorage } from "./storage"
import { selection } from "./download-selection"
import { buildDownload } from "./note-set-download"
import { getFanoutUrl, warmWorkers } from "./ingest-fanout"
import { logger } from "./log"

const log = logger("ingest")
export const exportLifetime = 15 * 60_000

/** One claim per idle worker. The transaction ends before any blob I/O. */
export async function runExport(localJob?: string) {
  const [job] = await db.update(noteExports).set({ status: "running" })
    .where(sql`id = (select id from note_exports where status = 'pending'
      and expires_at > now() ${localJob ? sql`and id = ${localJob}` : sql``} order by expires_at limit 1 for update skip locked)`)
    .returning()
  if (!job) return false
  const release = holdBusy()
  const finish = (status: "failed" | "changed" | "ready", blobId: string | null = null) =>
    db.update(noteExports).set({ status, blobId })
      .where(and(eq(noteExports.id, job.id), gt(noteExports.expiresAt, new Date())))
  const current = () => selection(job.noteSetId, job.orgId, job.part)
  try {
    const plan = await current()
    if (!plan || plan.revision !== job.revision) {
      await finish("changed")
    } else {
      const storage = getStorage(plan.mode)
      const bytes = await buildDownload(plan.parts, job.format === "zip", id => storage.read(id, "cleaned"))
      if ((await current())?.revision !== job.revision) {
        await finish("changed")
      } else {
        // Keep the storage key independent of the client-visible job id.
        const key = randomUUID()
        await getStorage(getDefaultStorageMode()).upload(key, "download", bytes)
        await finish("ready", key)
      }
    }
  } catch {
    log.warn("could not prepare note set download")
    await finish("failed")
  } finally {
    release()
  }
  return true
}

// Sweep orphan blobs too (e.g. the set was deleted during an upload).
export async function sweepExports(now = new Date()) {
  await db.delete(noteExports).where(lt(noteExports.expiresAt, now))
  // If a worker went away before claiming, give the next worker a wake-up.
  const url = getFanoutUrl()
  if (url && await db.query.noteExports.findFirst({
    columns: { id: true },
    where: and(eq(noteExports.status, "pending"), gt(noteExports.expiresAt, now)),
  })) warmWorkers(url, 1)
  await getStorage(getDefaultStorageMode()).deleteOlderThan?.("download", new Date(now.getTime() - exportLifetime))
}
