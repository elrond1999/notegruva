import { db } from "@/db/index"
import { files, stageRuns } from "@/db/schema"
import type { BlobStorage } from "@/lib/storage"
import { processFileBuffer } from "@/lib/process-file"
import { storedExtract } from "@/lib/stored-extract"
import { preparePageSlices } from "@/lib/prepare-page"
import { createId } from "@/lib/ids"
import { keepOriginalIfDue, keepSliceOriginal } from "@/lib/original-scan"
import { checkScanCut } from "@/lib/scan-cut"
import { editedSinceReadBegan, imageEditAfterRead } from "@/lib/image-edits"
import { generateDisplay, generatePreview } from "@notegruva/core/preview"
import { measurePencil } from "@notegruva/core/clean"
import { executeExtractStage } from "@notegruva/core/pipeline/stages/extract-stage"
import type { CleanAnalysis } from "@notegruva/core/clean"
import type { OrientAnalysis } from "@notegruva/core/orient"
import { countStaffSystems, detectFinalBarline, detectRehearsalMarks } from "@notegruva/core/orient"
import { pipeline } from "@notegruva/core/pipeline"
import { timed } from "@notegruva/telemetry"
import { eq } from "drizzle-orm"
import { logger } from "@/lib/log"

const log = logger("pipeline")

/**
 * Makes and stores the page's display image, the cleaned page at screen size
 * for the lightbox (docs/spec/storage-and-database.md, *Blob categories*).
 * Null when that fails: the page is not failed for it, and the lightbox shows
 * the cleaned page instead. A caller that just stored a new cleaned page
 * writes the null too, so an old display image never shows a page that changed.
 */
export async function storeDisplayImage(
  id: string,
  cleanedBuffer: Buffer,
  storage: BlobStorage,
  ctx: { noteSetId: string; fileId: string },
): Promise<string | null> {
  try {
    const display = await timed({ stage: "display", ...ctx }, () => generateDisplay(cleanedBuffer))
    return await timed({ stage: "upload.display", ...ctx }, () => storage.upload(id, "display", display))
  } catch (err) {
    log.warn("display image not stored, the lightbox shows the cleaned page", { fileId: id, error: String(err) })
    return null
  }
}

/**
 * Process a single image buffer through the full pipeline
 * (orient → clean → extract), upload results, and update DB.
 */
export async function processAndStore(
  id: string,
  noteSetId: string,
  buffer: Buffer,
  storage: BlobStorage,
  foregroundHeader?: Buffer,
): Promise<void> {
  const { cleanedBuffer, previewBuffer, cleanAnalysis, orientAnalysis, extractResult } =
    await processFileBuffer(buffer, { noteSetId, fileId: id }, foregroundHeader)

  const [cleanedBlobUrl, previewBlobUrl, displayBlobUrl] = await Promise.all([
    timed({ stage: "upload.cleaned", noteSetId, fileId: id }, () =>
      storage.upload(id, "cleaned", cleanedBuffer),
    ),
    timed({ stage: "upload.preview", noteSetId, fileId: id }, () =>
      storage.upload(id, "preview", previewBuffer),
    ),
    storeDisplayImage(id, cleanedBuffer, storage, { noteSetId, fileId: id }),
  ])

  const analysisResult = {
    orientation: orientAnalysis.correction,
    skewDeg: orientAnalysis.skewDeg,
    isBlank: cleanAnalysis.isBlank,
    crop: cleanAnalysis.crop,
    imageType: orientAnalysis.imageType,
    staffSystemCount: cleanAnalysis.staffSystemCount,
    hasFinalBarline: cleanAnalysis.hasFinalBarline,
    rehearsalMarks: cleanAnalysis.rehearsalMarks,
  }

  await db
    .update(files)
    .set({
      cleanedBlobUrl,
      previewBlobUrl,
      displayBlobUrl,
      cleanAnalysis: analysisResult,
      status: "done",
      // A re-run by hand (lib/rerun-pages.ts) is done: this was the full read.
      rerunMode: null,
      // The image now comes from the raw scan, so a hand edit of the old one
      // is gone and no longer waits to be read (lib/image-edits.ts).
      imageEditedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(files.id, id))

  // Mark all stage_runs done
  for (const stage of pipeline.fileStages) {
    const result =
      stage.name === "clean"
        ? analysisResult
        : stage.name === "orient"
          ? {
              corrected: orientAnalysis.corrected,
              correction: orientAnalysis.correction,
              skewDeg: orientAnalysis.skewDeg,
              signals: orientAnalysis.signals,
            }
          : stage.name === "extract"
            ? storedExtract(extractResult)
            : {}

    await db
      .update(stageRuns)
      .set({ status: "done", result, updatedAt: new Date() })
      .where(
        eq(
          stageRuns.id,
          (
            await db.query.stageRuns.findFirst({
              where: (sr, { and, eq }) =>
                and(eq(sr.fileId, id), eq(sr.stage, stage.name)),
            })
          )!.id,
        ),
      )
  }
}

/**
 * Process a file whose orient + clean stages were marked done during ingest
 * (page-level pipeline upstream of the splitter). Reads the existing cleaned
 * blob, runs only extract + preview, uploads the preview, and marks the
 * file/extract stage done. Used by the /process route for PDF-ingested files.
 */
export async function processExtractOnly(
  id: string,
  noteSetId: string,
  cleanedBuffer: Buffer,
  imageType: "sheet" | "cover",
  storage: BlobStorage,
  /** When the caller began fetching `cleanedBuffer`: an image edit stamped
   *  before it is covered by this read (lib/image-edits.ts). */
  readStartedAt: Date,
): Promise<void> {
  const ctx = { noteSetId, fileId: id }
  const [previewBuffer, extractResult] = await Promise.all([
    timed({ stage: "preview", ...ctx }, () => generatePreview(cleanedBuffer, 600)),
    timed({ stage: "extract", ...ctx }, () =>
      executeExtractStage({ cleanedBuffer, imageType, context: ctx }),
    ),
  ])

  // An edit saved during this read already stored its own preview and display
  // image: these show the old image and must not replace them.
  const edited = await editedSinceReadBegan(id, readStartedAt)
  const [previewBlobUrl, displayBlobUrl] = edited
    ? [undefined, undefined]
    : await Promise.all([
        timed({ stage: "upload.preview", ...ctx }, () => storage.upload(id, "preview", previewBuffer)),
        // The cleaned page did not change: a failed display image keeps the old one.
        storeDisplayImage(id, cleanedBuffer, storage, ctx).then((url) => url ?? undefined),
      ])

  const sr = await db.query.stageRuns.findFirst({
    where: (sr, { and, eq }) => and(eq(sr.fileId, id), eq(sr.stage, "extract")),
  })
  if (sr) {
    await db
      .update(stageRuns)
      .set({
        status: "done",
        result: storedExtract(extractResult),
        updatedAt: new Date(),
      })
      .where(eq(stageRuns.id, sr.id))
  }

  // Last, once the reading is stored: the page is done, and an image edit
  // made before this read no longer waits. A crash before this line leaves
  // the page claimed, so it is read again.
  await db
    .update(files)
    .set({
      ...(previewBlobUrl ? { previewBlobUrl } : {}),
      ...(displayBlobUrl ? { displayBlobUrl } : {}),
      status: "done",
      imageEditedAt: imageEditAfterRead(readStartedAt),
      // A page on this path has no re-run waiting: a `raw` one is read by
      // `processAndStore`. This clears an old `vision` mark (removed
      // 2026-12-15, lib/rerun-pages.ts) so it does not stay on the row.
      rerunMode: null,
      updatedAt: new Date(),
    })
    .where(eq(files.id, id))
}

/**
 * Process a slice (or single page) whose orient + clean stages already ran
 * at the page level — typically the case after the multi-voice splitter
 * fans a page out to per-voice File records. Runs only extract + preview,
 * uploads the cleaned blob, and writes the supplied page-level analyses
 * into the orient/clean stage_runs so the UI sees a full set of completed
 * stages even though the work happened upstream.
 */
export async function processCleanedAndStore(
  id: string,
  noteSetId: string,
  cleanedBuffer: Buffer,
  orientAnalysis: OrientAnalysis,
  cleanAnalysis: CleanAnalysis,
  storage: BlobStorage,
  foregroundHeader?: Buffer,
): Promise<void> {
  const ctx = { noteSetId, fileId: id }
  const [
    previewBuffer,
    extractResult,
    sliceStaffSystemCount,
    sliceFinalBarline,
    sliceRehearsalMarks,
  ] = await Promise.all([
    timed({ stage: "preview", ...ctx }, () => generatePreview(cleanedBuffer, 600)),
    timed({ stage: "extract", ...ctx }, () =>
      executeExtractStage({
        cleanedBuffer,
        imageType: orientAnalysis.imageType,
        context: ctx,
        foregroundHeader: orientAnalysis.correction === 0 ? foregroundHeader : undefined,
      }),
    ),
    // Page-level staffSystemCount covers the whole sheet; for each slice we
    // need its own count so per-voice completeness sums correctly. Same for
    // the final-barline signal — a final bar on one voice's slice doesn't
    // mean its sibling slice (a different voice) is also "complete". Same
    // for rehearsal-mark letters — every voice has its own column of letters
    // down the left of its slice, and a sibling slice's letters belong to a
    // different voice's row in the validation summary. This is the ONLY
    // place letters are detected for worker-processed pages: preparePageSlices
    // runs clean() with detectRehearsalMarks: false, so the page-level
    // cleanAnalysis.rehearsalMarks passed in is null and must not be stored.
    countStaffSystems(cleanedBuffer).catch(() => 0),
    detectFinalBarline(cleanedBuffer).catch(() => ({ hasFinalBarline: false })),
    detectRehearsalMarks(cleanedBuffer, ctx).catch((): { marks: null } => ({ marks: null })),
  ])

  const [cleanedBlobUrl, previewBlobUrl, displayBlobUrl] = await Promise.all([
    timed({ stage: "upload.cleaned", ...ctx }, () => storage.upload(id, "cleaned", cleanedBuffer)),
    timed({ stage: "upload.preview", ...ctx }, () => storage.upload(id, "preview", previewBuffer)),
    storeDisplayImage(id, cleanedBuffer, storage, ctx),
  ])

  const analysisResult = {
    orientation: orientAnalysis.correction,
    skewDeg: orientAnalysis.skewDeg,
    isBlank: cleanAnalysis.isBlank,
    crop: cleanAnalysis.crop,
    imageType: orientAnalysis.imageType,
    staffSystemCount: sliceStaffSystemCount,
    hasFinalBarline: sliceFinalBarline.hasFinalBarline,
    rehearsalMarks: sliceRehearsalMarks.marks,
  }

  await db
    .update(files)
    .set({
      cleanedBlobUrl,
      previewBlobUrl,
      displayBlobUrl,
      cleanAnalysis: analysisResult,
      status: "done",
      updatedAt: new Date(),
    })
    .where(eq(files.id, id))

  for (const stage of pipeline.fileStages) {
    const result =
      stage.name === "clean"
        ? analysisResult
        : stage.name === "orient"
          ? {
              corrected: orientAnalysis.corrected,
              correction: orientAnalysis.correction,
              skewDeg: orientAnalysis.skewDeg,
              signals: orientAnalysis.signals,
            }
          : stage.name === "extract"
            ? storedExtract(extractResult)
            : {}

    await db
      .update(stageRuns)
      .set({ status: "done", result, updatedAt: new Date() })
      .where(
        eq(
          stageRuns.id,
          (
            await db.query.stageRuns.findFirst({
              where: (sr, { and, eq }) =>
                and(eq(sr.fileId, id), eq(sr.stage, stage.name)),
            })
          )!.id,
        ),
      )
  }
}

/** Upload a page/slice's raw image + small raw preview, recording the URL so
 * the UI can show the page while OCR runs and reextract can reprocess it. */
export async function uploadRawAndPreview(
  id: string,
  rawBuffer: Buffer,
  storage: BlobStorage,
): Promise<void> {
  const rawUpload = storage.upload(id, "raw", rawBuffer)
  const previewUpload = generatePreview(rawBuffer, 600).then((p) =>
    storage.upload(id, "raw-preview", p),
  )
  previewUpload.catch(() => {})
  // Pencil is read on the raw page, before cleaning, which may whiten light grey.
  // A page that cannot be measured stays null and takes no part in the rank.
  const pencilMeasured = measurePencil(rawBuffer).catch((error: unknown) => {
    log.warn("pencil measure failed", { fileId: id, error: String(error) })
    return null
  })
  const [rawBlobUrl, pencilMarks] = await Promise.all([rawUpload, pencilMeasured])
  await Promise.all([
    db
      .update(files)
      // Source-PDF page rows are created with fileSize 0 (unknown until
      // rendered); backfill it now that we have the page image bytes.
      .set({ rawBlobUrl, fileSize: rawBuffer.length, pencilMarks, updatedAt: new Date() })
      .where(eq(files.id, id)),
    previewUpload,
  ])
}

/** Create a File row + its file-stage runs for an extra voice slice. Marked
 * `processing` with a claimed_at so the stale sweep can reclaim it (via its raw
 * blob) if this worker dies before the slice finishes. */
async function createSliceRecords(
  id: string,
  noteSetId: string,
  originalName: string,
  fileSize: number,
  sortOrder: number,
  batchDocumentId: string | null,
): Promise<void> {
  await db.insert(files).values({
    id,
    noteSetId,
    originalName,
    mimeType: "image/png",
    fileSize,
    sortOrder,
    status: "processing",
    claimedAt: new Date(),
    // A slice belongs to the same uploaded file as the page it was cut from.
    batchDocumentId,
  })
  for (const stage of pipeline.fileStages) {
    await db.insert(stageRuns).values({
      id: createId(),
      stage: stage.name,
      fileId: id,
      noteSetId,
      status: "processing",
    })
  }
}

export interface PreparePageTarget {
  id: string
  originalName: string
  sortOrder: number
}

/**
 * Worker-side page processing: take a single page image (a rendered PDF page or
 * a directly-uploaded image), run orient -> clean -> split, and store the
 * result. This is the heavy per-page work, now done on a worker claiming one
 * page row instead of up front on the web tier.
 *
 * The claimed row becomes the first slice. Multi-voice pages fan out into
 * sibling File rows for the extra voices, each processed inline (a page yields
 * at most a handful of voices, so re-queuing them buys nothing — and keeping
 * them on one worker means a page never half-completes across machines).
 */
export async function preparePageAndStore(
  file: PreparePageTarget,
  noteSetId: string,
  pageBuffer: Buffer,
  storage: BlobStorage,
  context: { pageNumber?: number; longSideMm?: number; foregroundHeader?: Buffer } = {},
): Promise<void> {
  // Must land before `raw` is overwritten below. Runs beside the slow orient and
  // clean, so it adds no time to the page, and it never rejects.
  const originalKept = keepOriginalIfDue(file.id, pageBuffer, storage)
  // The scan check needs the page as it came in, which `originalKept` only
  // yields the first time: a page claimed again may be reading its cleaned self,
  // whose crop margin looks like a cut. Runs beside orient and clean, so its
  // email leaves long before this page is done, and it never rejects. An image
  // file has no known size on paper, so there is nothing to judge it by.
  const { longSideMm } = context
  const scanChecked = originalKept.then((kept) =>
    kept && longSideMm !== undefined ? checkScanCut(file.id, kept, longSideMm) : null,
  )
  const { slices, orientAnalysis, cleanAnalysis } = await preparePageSlices(
    pageBuffer,
    file.originalName,
    (i) => `${file.originalName} (del ${i + 1})`,
    // The claimed row's id becomes the first slice, so page-level timings
    // (orient, clean, rehearsal) stay traceable to a file after page moves.
    { noteSetId, fileId: file.id, pageNumber: context.pageNumber },
  )
  const [keptOriginal, scanCut] = await Promise.all([originalKept, scanChecked])
  const multiVoice = slices.length > 1

  // First slice -> the claimed row. Rename to match its siblings when split.
  if (multiVoice) {
    await db
      .update(files)
      .set({ originalName: slices[0].name, updatedAt: new Date() })
      .where(eq(files.id, file.id))
  }
  await uploadRawAndPreview(file.id, slices[0].rawBuffer, storage)
  await processCleanedAndStore(
    file.id,
    noteSetId,
    slices[0].cleanedBuffer,
    orientAnalysis,
    cleanAnalysis,
    storage,
    multiVoice ? undefined : context.foregroundHeader,
  )

  // Extra voices -> sibling rows, sorted just after the parent page.
  const parent = multiVoice
    ? await db.query.files.findFirst({
        where: eq(files.id, file.id),
        columns: { batchDocumentId: true },
      })
    : null
  for (let i = 1; i < slices.length; i++) {
    const sliceId = createId()
    await createSliceRecords(
      sliceId,
      noteSetId,
      slices[i].name,
      slices[i].cleanedBuffer.length,
      file.sortOrder + i,
      parent?.batchDocumentId ?? null,
    )
    await uploadRawAndPreview(sliceId, slices[i].rawBuffer, storage)
    if (keptOriginal) await keepSliceOriginal(sliceId, keptOriginal, storage)
    if (scanCut) {
      const sliceCut = { ...scanCut, sheet: file.id }
      await db.update(files).set({ scanCut: sliceCut }).where(eq(files.id, sliceId))
    }
    await processCleanedAndStore(
      sliceId,
      noteSetId,
      slices[i].cleanedBuffer,
      orientAnalysis,
      cleanAnalysis,
      storage,
    )
  }
}
