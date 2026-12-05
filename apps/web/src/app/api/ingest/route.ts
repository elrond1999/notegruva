import { db } from "@/db/index"
import { noteSets } from "@/db/schema"
import { getStorage } from "@/lib/storage"
import { kickProcessing } from "@/lib/ingest-kick"
import { UPLOAD_GATE_TTL_MS } from "@/lib/note-set-ready"
import { intakeImage, intakePdf, nextSortBase } from "@/lib/ingest-intake"
import { findOpenBatchForStaging, recordBatchDocument, withBatchLock } from "@/lib/ingest-batch"
import { createId } from "@/lib/ids"
import { requireEditableNoteSetOrResponse } from "@/lib/note-set-access"
import { and, eq, sql } from "drizzle-orm"

/**
 * Thin ingest: the web tier does NO rendering, sharp, or OCR. It only lands
 * `pending` work rows (via lib/ingest-intake.ts) and kicks the server-side
 * drain; the worker pool does all the heavy per-page work (render → orient →
 * clean → split → extract). Email ingestion goes through the same intake seam
 * — see /api/ingest/email.
 */

function sseEvent(data: Record<string, unknown>): string {
  return `data: ${JSON.stringify(data)}\n\n`
}

export async function POST(request: Request) {
  const formData = await request.formData()
  const file = formData.get("file") as File | null
  const noteSetId = formData.get("noteSetId") as string | null

  if (!file || !noteSetId) {
    return Response.json({ error: "Missing file or noteSetId" }, { status: 400 })
  }

  const orgId = await requireEditableNoteSetOrResponse(noteSetId)
  if (orgId instanceof Response) return orgId

  const noteSet = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { storageMode: true },
  })
  if (!noteSet) {
    return Response.json({ error: "Note set not found" }, { status: 404 })
  }
  const storage = getStorage(noteSet.storageMode)

  // Defensively hold the upload gate while this request is in flight so Phase 2
  // can't finalize on a partial set even if a client heartbeat is missed. The
  // client's /api/ingest/uploading heartbeat is the primary signal.
  await db
    .update(noteSets)
    .set({ uploadingUntil: sql`now() + (${UPLOAD_GATE_TTL_MS} || ' milliseconds')::interval` })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

  const isPdf = file.type === "application/pdf" || file.name.endsWith(".pdf")

  // A drop on the home page lands in an upload batch's staging set: record
  // each file as a batch document, so grouping can tell the files apart
  // (docs/spec.md, *Batch ingestion*). A drop on a note set's own page is
  // not a batch and skips this.
  const batch = await findOpenBatchForStaging(noteSetId)
  // The intake gets the document id up front so the file's page rows carry it.
  const asBatchDocument = async <T>(
    intake: (batchDocumentId: string | undefined) => Promise<T>,
  ): Promise<T> => {
    if (!batch) return intake(undefined)
    return withBatchLock(batch.id, async () => {
      const documentId = createId()
      const sortStart = await nextSortBase(noteSetId)
      const result = await intake(documentId)
      await recordBatchDocument({
        id: documentId,
        batchId: batch.id,
        name: file.name,
        size: file.size,
        sortStart,
      })
      return result
    })
  }

  if (!isPdf) {
    // Single image — store the bytes as the page's raw blob, land one pending
    // row, and let the worker run the full pipeline (incl. multi-voice split).
    const buffer = Buffer.from(await file.arrayBuffer())
    try {
      const id = await asBatchDocument((batchDocumentId) =>
        intakeImage(noteSetId, storage, file.name, buffer, { batchDocumentId }),
      )
      // Server drives processing: the row is `pending`, kick the queue.
      await kickProcessing(noteSetId, orgId)
      return Response.json({ id, ids: [id] })
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error"
      return Response.json({ error: message }, { status: 500 })
    }
  }

  // PDF — store the source once, enumerate pages, land one pending page row
  // each. SSE-streamed for client compatibility, though it's now fast (no
  // rendering): the events just register the page rows for the UI.
  const pdfBuffer = Buffer.from(await file.arrayBuffer())

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder()
      let streamClosed = request.signal.aborted
      const closeStream = () => {
        if (streamClosed) return
        streamClosed = true
        try {
          controller.close()
        } catch {
          // already closed
        }
      }
      if (!streamClosed) {
        request.signal.addEventListener("abort", () => {
          streamClosed = true
        })
      }
      const send = (data: Record<string, unknown>) => {
        if (streamClosed) return
        try {
          controller.enqueue(encoder.encode(sseEvent(data)))
        } catch {
          streamClosed = true
        }
      }

      try {
        await asBatchDocument((batchDocumentId) =>
          intakePdf(
            noteSetId,
            storage,
            file.name,
            pdfBuffer,
            {
              onIdentified: (totalPages) =>
                send({
                  event: "identified",
                  type: "pdf",
                  totalPages,
                  fileName: file.name,
                  totalBytes: pdfBuffer.length,
                }),
              onPage: (page, total, name, id) =>
                send({ event: "page_queued", page, total, name, id }),
            },
            { batchDocumentId },
          ),
        )

        // All page rows are `pending` — the server drives processing from here
        // (fan-out in prod, background drain in dev). The client only observes.
        await kickProcessing(noteSetId, orgId)

        send({ event: "split_done" })
        send({ event: "done" })
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown error"
        send({ event: "error", message })
      } finally {
        closeStream()
      }
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  })
}
