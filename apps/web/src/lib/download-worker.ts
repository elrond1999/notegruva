import { randomUUID } from "node:crypto"
import { and, eq, gt, lt, sql } from "drizzle-orm"
import { db } from "@/db"
import { noteExports } from "@/db/schema"
import { holdBusy } from "./process-busy"
import { getDefaultStorageMode, getStorage } from "./storage"
import { selection } from "./download-selection"
import { buildDownload } from "./note-set-download"
import { wakeExportWorker } from "./export-wakeup"
import { logger } from "./log"

const log = logger("ingest")
export const exportLifetime = 15 * 60_000
export const smallExportPageLimit = 2
const smallPageByteLimit = 12 * 1024 * 1024
const smallPagePixelLimit = 24_000_000
let smallExportRunning = false

/** A short PDF can use the warm web process after its response. */
export async function runSmallExport(job: string) {
  if (smallExportRunning) return false
  smallExportRunning = true
  try {
    return await runExport(job, true)
  } finally {
    smallExportRunning = false
  }
}

/** One claim per idle worker. The transaction ends before any blob I/O. */
export async function runExport(localJob?: string, small = false) {
  const [job] = await db.update(noteExports).set({ status: "running" })
    .where(sql`id = (select id from note_exports where status = 'pending'
      and expires_at > now() ${localJob ? sql`and id = ${localJob}` : sql``} order by expires_at limit 1 for update skip locked)`)
    .returning()
  // The specific job may already be with a worker.
  if (!job) return small
  const release = holdBusy()
  const finish = (status: "pending" | "failed" | "changed" | "ready", blobId: string | null = null) =>
    db.update(noteExports).set({ status, blobId })
      .where(and(eq(noteExports.id, job.id), gt(noteExports.expiresAt, new Date())))
  const current = () => selection(job.noteSetId, job.orgId, job.part)
  try {
    const plan = await current()
    if (!plan || plan.revision !== job.revision) {
      await finish("changed")
    } else {
      const storage = getStorage(plan.mode)
      const readPage = small
        ? async (id: string) => {
            const page = await storage.readHead(id, "cleaned", smallPageByteLimit + 1)
            if (page.length > smallPageByteLimit) throw new Error("Page exceeds the web export size limit")
            return page
          }
        : (id: string) => storage.read(id, "cleaned")
      const bytes = await buildDownload(plan.parts, job.format === "zip", readPage,
        small ? { limitInputPixels: smallPagePixelLimit, timeoutSeconds: 3 } : undefined)
      if ((await current())?.revision !== job.revision) {
        await finish("changed")
      } else {
        // Keep the storage key independent of the client-visible job id.
        const key = randomUUID()
        await getStorage(getDefaultStorageMode()).upload(key, "download", bytes, small ? 10_000 : undefined)
        await finish("ready", key)
      }
    }
  } catch {
    if (small) {
      // Oversized images and I/O failures can use the ordinary worker budget.
      await finish("pending")
      return false
    }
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
  if (await db.query.noteExports.findFirst({
    columns: { id: true },
    where: and(eq(noteExports.status, "pending"), gt(noteExports.expiresAt, now)),
  })) wakeExportWorker()
  await getStorage(getDefaultStorageMode()).deleteOlderThan?.("download", new Date(now.getTime() - exportLifetime))
}
