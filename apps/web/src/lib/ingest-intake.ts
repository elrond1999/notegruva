/**
 * Intake: turning uploaded bytes into `pending` work rows.
 *
 * This is the seam every ingestion channel goes through — the browser upload
 * (`/api/ingest`) and email (`/api/ingest/email`) — so a new channel only has
 * to obtain bytes; everything downstream (claim → render → orient → clean →
 * split → extract → note-set pipeline) is identical regardless of how the
 * pages arrived.
 *
 * The web tier does NO rendering, sharp, or OCR here. It only lands rows:
 *
 *  - **PDF:** store the whole document once (the `source` blob) and insert one
 *    `pending` page row per page carrying (sourceId, sourcePageNumber). Each
 *    page is a unit of work, so the queue fans a big PDF's pages across the
 *    whole worker pool instead of one machine splitting it.
 *  - **Image:** store the bytes as the page's `raw` blob and insert one
 *    `pending` row; the worker runs the same pipeline from it.
 *
 * See docs/spec.md, *Ingestion: pull queue & autoscale*.
 */
import { db } from "@/db/index"
import { files, stageRuns } from "@/db/schema"
import { createId } from "@/lib/ids"
import { getPdfPageCount } from "@/lib/pdf-split"
import type { BlobStorage } from "@/lib/storage"
import { pipeline } from "@notegruva/core/pipeline"
import { eq, sql } from "drizzle-orm"

/** Gap between page sort_order values so worker-created voice slices can sit
 * between a page and the next without colliding. Voices/page never approach this. */
export const SORT_GAP = 100

/** Next free sort_order base for this note set (max existing + 1). Uploads are
 * sequential per the client queue, so there's no race here. */
export async function nextSortBase(noteSetId: string): Promise<number> {
  const row = await db
    .select({ max: sql<number | null>`max(${files.sortOrder})` })
    .from(files)
    .where(eq(files.noteSetId, noteSetId))
  return (row[0]?.max ?? 0) + 1
}

/**
 * Insert a `pending` work row + its file-stage runs. A worker can claim the row
 * the moment it lands (idle workers look for queued pages on their own, see
 * lib/worker-loop.ts), so everything it needs must be there first: the source
 * PDF (sourceId set) or the raw blob (`rawBlobUrl`, image upload) is stored
 * before this call, and the row and its stage runs land in one transaction.
 */
export async function createPendingRow(
  noteSetId: string,
  originalName: string,
  sortOrder: number,
  opts: {
    id?: string
    rawBlobUrl?: string
    sourceId?: string
    sourcePageNumber?: number
    fileSize?: number
    batchDocumentId?: string
  } = {},
): Promise<string> {
  const id = opts.id ?? createId()
  await db.transaction(async (tx) => {
    await tx.insert(files).values({
      id,
      noteSetId,
      originalName,
      mimeType: "image/png",
      fileSize: opts.fileSize ?? 0,
      sortOrder,
      status: "pending",
      rawBlobUrl: opts.rawBlobUrl ?? null,
      sourceId: opts.sourceId ?? null,
      sourcePageNumber: opts.sourcePageNumber ?? null,
      batchDocumentId: opts.batchDocumentId ?? null,
    })
    await tx.insert(stageRuns).values(
      pipeline.fileStages.map((stage) => ({
        id: createId(),
        stage: stage.name,
        fileId: id,
        noteSetId,
        status: "pending" as const,
      })),
    )
  })
  return id
}

/** Where the file came from, when it arrived through a batch: the
 *  `ingest_batch_documents` row every page of it is stamped with. */
export interface IntakeOptions {
  batchDocumentId?: string
}

/** Land a single image as one `pending` page row and return its file id. */
export async function intakeImage(
  noteSetId: string,
  storage: BlobStorage,
  name: string,
  buffer: Buffer,
  opts: IntakeOptions = {},
): Promise<string> {
  // The blob first: the row is claimable as soon as it lands.
  const id = createId()
  const rawBlobUrl = await storage.upload(id, "raw", buffer)
  const sortOrder = await nextSortBase(noteSetId)
  return createPendingRow(noteSetId, name, sortOrder, {
    id,
    rawBlobUrl,
    fileSize: buffer.length,
    batchDocumentId: opts.batchDocumentId,
  })
}

export interface PdfIntakeResult {
  sourceId: string
  totalPages: number
  ids: string[]
}

/** Progress hooks for a streaming caller; the intake itself works without them. */
export interface PdfIntakeEvents {
  /** Page count is known, before any row has landed. */
  onIdentified?: (totalPages: number) => void
  /** One `pending` page row landed. */
  onPage?: (page: number, total: number, pageName: string, id: string) => void
}

/**
 * Land a PDF: store it once under a source id, then one `pending` row per page.
 * Page rows carry no image yet — the claiming worker renders them.
 */
export async function intakePdf(
  noteSetId: string,
  storage: BlobStorage,
  name: string,
  buffer: Buffer,
  events: PdfIntakeEvents = {},
  opts: IntakeOptions = {},
): Promise<PdfIntakeResult> {
  const sourceId = createId()
  await storage.upload(sourceId, "source", buffer)

  // Page count only — parses structure, decodes nothing. Cheap at 100 MB.
  const totalPages = await getPdfPageCount(buffer)
  events.onIdentified?.(totalPages)

  const base = await nextSortBase(noteSetId)
  const ids: string[] = []
  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
    const pageName = `${name} (side ${pageNumber})`
    const id = await createPendingRow(noteSetId, pageName, base + (pageNumber - 1) * SORT_GAP, {
      sourceId,
      sourcePageNumber: pageNumber,
      batchDocumentId: opts.batchDocumentId,
    })
    ids.push(id)
    events.onPage?.(pageNumber, totalPages, pageName, id)
  }
  return { sourceId, totalPages, ids }
}

/** Extensions the pipeline can process — see docs/spec.md, *Supported file types*. */
const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "tif", "tiff", "bmp", "webp"]

export type IntakeKind = "pdf" | "image" | "unsupported"

/**
 * Classify an attachment/upload by declared type first, filename second.
 * Scanners and mail clients routinely send `application/octet-stream`, so the
 * extension has to be able to carry the decision on its own.
 */
export function classifyUpload(name: string, mimeType: string | null | undefined): IntakeKind {
  const type = (mimeType ?? "").toLowerCase()
  const ext = name.toLowerCase().split(".").pop() ?? ""
  if (type === "application/pdf" || ext === "pdf") return "pdf"
  if (type.startsWith("image/") && type !== "image/heic" && type !== "image/heif") return "image"
  if (IMAGE_EXTENSIONS.includes(ext)) return "image"
  return "unsupported"
}
