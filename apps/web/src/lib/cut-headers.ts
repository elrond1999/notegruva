/**
 * Give stored pages the part name back that the crop cut off
 * (`pnpm ops restore-cut-headers`; docs/spec/processing-pipeline.md, *Bleed
 * detection*). Until 2026-12-23 a short header ("Flute") on a small sheet on a
 * large glass was taken for a strip of a neighbouring sheet and trimmed.
 *
 * Each page is made again from its source scan, turned as it was then
 * (`clean_analysis`). Print above the stored crop that today's crop keeps is a
 * header that was cut (`findCutHeader`).
 *
 * The repair is an image edit made for the member (lib/image-edits.ts): it
 * stores the new images and stamps the page. What a person set stays, and the
 * set asks for "Analyser på nytt", which reads the page again on a worker. An
 * unsorted page has no such button, so it is queued to be read right away, as
 * after "Roter" (lib/staging-page-actions.ts).
 */
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm"
import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { readPngSize } from "@/lib/image-edit-upload"
import { imageEditStamp } from "@/lib/image-edits"
import { extractPageImage, openPdfDocument } from "@/lib/pdf-split"
import { storeDisplayImage, uploadRawAndPreview } from "@/lib/process-and-store"
import { queueEditedStagingPages } from "@/lib/staging-page-actions"
import { getStorage, type StorageMode } from "@/lib/storage"
import { isSyncLocked } from "@/lib/sync-lock"
import { clean, findCutHeader, type CropBox } from "@notegruva/core/clean"
import { turnPage } from "@notegruva/core/orient"
import { generatePreview } from "@notegruva/core/preview"

/** What `clean_analysis` holds about how the page was cut out of its scan. */
interface StoredCut {
  orientation: number
  skewDeg: number
  crop: CropBox
}

export interface PageInUse {
  id: string
  noteSetId: string
  orgId: string
  title: string | null
  sourceId: string
  pageNumber: number
  storageMode: StorageMode
  updatedAt: Date
  cut: StoredCut
}

/** Why a page with a cut header is left as it is. */
export type LeftAlone = "image changed since" | "being read or edited" | "set is being uploaded"

export interface CutHeaderCheck {
  checked: number
  cut: PageInUse[]
  /** Cut too, but the stored image is no longer the one the crop made: a
   *  person edited it, or it was read again from its raw image. */
  changed: PageInUse[]
  failed: { id: string; reason: string }[]
}

/** A crop that starts higher than this on the scan cut no header off: the crop
 *  only trims print that is 4 rows down and 4 rows high (`detectBleed`). */
const LOWEST_CUT = 8

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

/** `clean_analysis` as stored, or null when it does not say how the page was cut. */
export function storedCut(cleanAnalysis: unknown): StoredCut | null {
  if (!isRecord(cleanAnalysis) || !isRecord(cleanAnalysis.crop)) return null
  const { orientation, skewDeg } = cleanAnalysis
  const { left, top, width, height } = cleanAnalysis.crop
  if (typeof orientation !== "number" || typeof skewDeg !== "number") return null
  if (typeof left !== "number" || typeof top !== "number") return null
  if (typeof width !== "number" || typeof height !== "number") return null
  return { orientation, skewDeg, crop: { left, top, width, height } }
}

/**
 * The pages a set shows, cut from a source scan. Versions and ignored pages are
 * left out: nobody plays from them.
 */
export async function pagesInUse({ noteSetIds, ids }: { noteSetIds?: string[]; ids?: string[] } = {}): Promise<PageInUse[]> {
  const rows = await db
    .select({
      id: files.id,
      noteSetId: files.noteSetId,
      orgId: noteSets.orgId,
      title: noteSets.title,
      sourceId: files.sourceId,
      pageNumber: files.sourcePageNumber,
      storageMode: noteSets.storageMode,
      updatedAt: files.updatedAt,
      cleanAnalysis: files.cleanAnalysis,
    })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(
      and(
        eq(files.status, "done"),
        isNotNull(files.sourceId),
        isNotNull(files.sourcePageNumber),
        isNotNull(files.cleanedBlobUrl),
        isNull(files.duplicateOfId),
        isNull(files.ignoredAt),
        noteSetIds ? inArray(files.noteSetId, noteSetIds) : undefined,
        ids ? inArray(files.id, ids) : undefined,
      ),
    )
    .orderBy(asc(files.sourceId), asc(files.sourcePageNumber))
  return rows.flatMap(({ cleanAnalysis, sourceId, pageNumber, ...row }) => {
    const cut = storedCut(cleanAnalysis)
    if (!cut || sourceId === null || pageNumber === null) return []
    // A page named by its id was found another way: its crop says nothing.
    if (!ids && cut.crop.top < LOWEST_CUT) return []
    return [{ ...row, sourceId, pageNumber, cut }]
  })
}

/** Read the given pages from their source scans, each turned as it was stored.
 *  A page or a source that can not be read is reported and passed over. */
async function eachPage(
  pages: readonly PageInUse[],
  visit: (page: PageInUse, turned: Buffer) => Promise<void>,
  onDone?: (done: number, of: number) => void,
): Promise<{ id: string; reason: string }[]> {
  const failed: { id: string; reason: string }[] = []
  let done = 0
  for (const sourceId of new Set(pages.map((p) => p.sourceId))) {
    const ofSource = pages.filter((p) => p.sourceId === sourceId)
    try {
      const pdf = await openPdfDocument(await getStorage(ofSource[0].storageMode).read(sourceId, "source", 120_000))
      try {
        for (const page of ofSource) {
          try {
            const { image } = await extractPageImage(pdf, page.pageNumber)
            await visit(page, (await turnPage(image, page.cut.orientation, page.cut.skewDeg)) ?? image)
          } catch (error) {
            failed.push({ id: page.id, reason: reasonOf(error) })
          }
          onDone?.(++done, pages.length)
        }
      } finally {
        await pdf.destroy()
      }
    } catch (error) {
      failed.push(...ofSource.map((page) => ({ id: page.id, reason: reasonOf(error) })))
    }
  }
  return failed
}

/** Find the pages whose header was cut off. Writes nothing. */
export async function findCutHeaders(
  pages: readonly PageInUse[],
  onDone?: (done: number, of: number) => void,
): Promise<CutHeaderCheck> {
  const cut: PageInUse[] = []
  const changed: PageInUse[] = []
  const failed = await eachPage(
    pages,
    async (page, turned) => {
      const header = await findCutHeader(turned, page.cut.crop)
      if (!header) return
      const size = readPngSize(await getStorage(page.storageMode).readHead(page.id, "cleaned", 64), false)
      const same =
        size !== null &&
        Math.abs(size.width - header.storedSize.width) <= 2 &&
        Math.abs(size.height - header.storedSize.height) <= 2
      ;(same ? cut : changed).push(page)
    },
    onDone,
  )
  return { checked: pages.length - failed.length, cut, changed, failed }
}

/** Why this page must not be written to now, read just before the write. */
async function leaveAlone(page: PageInUse): Promise<LeftAlone | null> {
  const [now] = await db
    .select({
      status: files.status,
      updatedAt: files.updatedAt,
      imageEditedAt: files.imageEditedAt,
      sync: noteSets.externalIngestStatus,
    })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(eq(files.id, page.id))
  if (now && isSyncLocked(now.sync)) return "set is being uploaded"
  if (!now || now.status !== "done" || now.imageEditedAt) return "being read or edited"
  return now.updatedAt.getTime() === page.updatedAt.getTime() ? null : "image changed since"
}

export interface RestoreResult {
  restored: PageInUse[]
  /** How many of them are unsorted pages, now queued to be read. */
  queued: number
  left: { id: string; reason: LeftAlone }[]
  failed: { id: string; reason: string }[]
}

/**
 * Store the whole page over the cut one and stamp it as an edited image. The
 * page's approval stays: the music on it is the same. The new crop is written
 * last, so a page whose images were stored but not stamped is found and done
 * again by the next run.
 */
export async function restoreCutHeaders(
  pages: readonly PageInUse[],
  onDone?: (done: number, of: number) => void,
): Promise<RestoreResult> {
  const restored: PageInUse[] = []
  const left: { id: string; reason: LeftAlone }[] = []
  let queued = 0
  const failed = await eachPage(
    pages,
    async (page, turned) => {
      const { id, noteSetId } = page
      const { outputBuffer, analysis } = await clean(turned, {
        detectRehearsalMarks: false,
        context: { noteSetId, fileId: id },
      })
      const reason = await leaveAlone(page)
      if (reason) {
        left.push({ id, reason })
        return
      }
      const storage = getStorage(page.storageMode)
      const [cleanedBlobUrl, previewBlobUrl, displayBlobUrl] = await Promise.all([
        storage.upload(id, "cleaned", outputBuffer),
        generatePreview(outputBuffer, 600).then((preview) => storage.upload(id, "preview", preview)),
        storeDisplayImage(id, outputBuffer, storage, { noteSetId, fileId: id }),
        // "OCR + Analyse" reads the raw image, so it must be whole too.
        uploadRawAndPreview(id, outputBuffer, storage),
      ])
      const { crop, staffSystemCount, hasFinalBarline } = analysis
      await db
        .update(files)
        .set({
          cleanedBlobUrl,
          previewBlobUrl,
          displayBlobUrl,
          // Over what is there: rehearsal letters and the page order stay.
          cleanAnalysis: sql`${files.cleanAnalysis} || ${JSON.stringify({ crop, staffSystemCount, hasFinalBarline })}::jsonb`,
          imageEditedAt: imageEditStamp,
          updatedAt: new Date(),
        })
        .where(eq(files.id, id))
      restored.push(page)
      queued += (await queueEditedStagingPages(page.orgId, [id])).size
    },
    onDone,
  )
  return { restored, queued, left, failed }
}
