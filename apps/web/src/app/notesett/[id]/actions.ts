"use server"

import { db } from "@/db/index"
import { files, noteSets, stageRuns } from "@/db/schema"
import { and, eq, inArray, sql } from "drizzle-orm"
import { extractForBrowser } from "@/lib/stored-extract"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { getStorage, detectModeFromUrl, type BlobStorage } from "@/lib/storage"
import { saveTypedMetadata, type MetadataEdit } from "@/lib/typed-metadata"
import { requireNoteSetOrgId, requireEditableNoteSet, requireEditableFile, assertNotSyncLocked } from "@/lib/note-set-access"
import { logger } from "@/lib/log"
import { orgHasFeature } from "@/lib/org-features"
import { refreshVoiceSummary } from "@/lib/voice-summary"
import { withAuth } from "@workos-inc/authkit-nextjs"
import { getOrganizationName } from "@/lib/auth"
import { sendNoteSetFeedback } from "@/lib/note-set-feedback"
import { FEEDBACK_MAX_LENGTH } from "@/lib/note-set-feedback-limit"
import { setRescanRequested } from "@/lib/rescan"
import { mergeVoice, otherSetsVoiceNames, saveVoiceName } from "@/lib/voice-rename"
import { normalizeVoiceName } from "@/lib/voice-names"
import { isGroupKey, voiceGroupOf } from "@/lib/custom-voice"
import { createVoiceForPage, loadStoredCustomVoice, removeManualVoice } from "@/lib/voice-create"
import {
  findSameSetVoices,
  suggestLibraryNames,
  voiceMeant,
  type RenameResult,
  type SetVoice,
} from "@/lib/voice-similar"
import { deleteNoteSet } from "@/app/actions"
import { keepPageInSet, promoteVersion, setPageVerdict as writePageVerdict } from "@/lib/page-review"
import type { PageVerdict } from "@/lib/page-verdict"
import { barFactsUrls } from "@/lib/bar-facts-store"
import { hasLiveOriginal } from "@/lib/original-scan"
import { STAGING_HREF } from "@/lib/staging-href"
import { mergeNoteSetInto } from "@/lib/note-set-merge"
import { observe, recordManualAction } from "@/lib/manual-actions"
import { countPendingImageEdits, imageEditStamp } from "@/lib/image-edits"
import { PENDING_IMAGE_EDITS_REASON } from "@/lib/note-set-status"
import {
  IMAGE_EDIT_FIELDS,
  MAX_EDIT_UPLOAD_BYTES,
  MAX_PREVIEW_UPLOAD_BYTES,
  MAX_DISPLAY_UPLOAD_BYTES,
  PREVIEW_WIDTH,
  editRegion,
  normalizeRotation,
  type ImageEdit,
} from "@/lib/image-edit-geometry"
import { checkImageEditUpload, parseImageEdit, readPngSize } from "@/lib/image-edit-upload"

const log = logger("pipeline")
const mailLog = logger("mail")

export interface FileStatus {
  id: string
  status: "pending" | "processing" | "done" | "failed"
  cleanAnalysis: unknown
  errorMessage: string | null
  activeStage: string | null
  duplicateOfId: string | null
  ignoredAt: string | null
  extract: unknown
  pageCategory: "overview" | "instrument" | "cover" | "score" | null
  pageCategorySource: "auto" | "manual" | null
  assignedInstrument: unknown
  assignedInstrumentSource: "auto" | "manual" | null
  rescanRequestedAt: string | null
  scanCut: unknown
  pageApprovedAt: string | null
  hasOriginal: boolean
}

export async function getFileStatuses(ids: string[], noteSetId: string): Promise<FileStatus[]> {
  if (ids.length === 0) return []
  await requireNoteSetOrgId(noteSetId)

  const rows = await db
    .select({
      id: files.id,
      status: files.status,
      cleanAnalysis: files.cleanAnalysis,
      errorMessage: files.errorMessage,
      duplicateOfId: files.duplicateOfId,
      ignoredAt: files.ignoredAt,
      pageCategory: files.pageCategory,
      pageCategorySource: files.pageCategorySource,
      assignedInstrument: files.assignedInstrument,
      assignedInstrumentSource: files.assignedInstrumentSource,
      rescanRequestedAt: files.rescanRequestedAt,
      pageApprovedAt: files.pageApprovedAt,
      originalExpiresAt: files.originalExpiresAt,
      scanCut: files.scanCut,
    })
    .from(files)
    // Scope to the verified note set so a client can't probe files in another org.
    .where(and(inArray(files.id, ids), eq(files.noteSetId, noteSetId)))

  const activeRuns = await db
    .select({
      fileId: stageRuns.fileId,
      stage: stageRuns.stage,
    })
    .from(stageRuns)
    .where(
      and(
        eq(stageRuns.status, "processing"),
        inArray(stageRuns.fileId, ids),
      ),
    )

  const extractRuns = await db
    .select({
      fileId: stageRuns.fileId,
      result: extractForBrowser,
    })
    .from(stageRuns)
    .where(
      and(
        eq(stageRuns.stage, "extract"),
        eq(stageRuns.status, "done"),
        inArray(stageRuns.fileId, ids),
      ),
    )

  const stageMap = new Map(
    activeRuns
      .filter((r): r is typeof r & { fileId: string } => r.fileId != null)
      .map((r) => [r.fileId, r.stage]),
  )

  const extractMap = new Map(
    extractRuns
      .filter((r): r is typeof r & { fileId: string } => r.fileId != null)
      .map((r) => [r.fileId, r.result]),
  )

  return rows.map(({ originalExpiresAt, ...r }) => ({
    ...r,
    hasOriginal: hasLiveOriginal(originalExpiresAt),
    ignoredAt: r.ignoredAt?.toISOString() ?? null,
    rescanRequestedAt: r.rescanRequestedAt?.toISOString() ?? null,
    pageApprovedAt: r.pageApprovedAt?.toISOString() ?? null,
    activeStage: stageMap.get(r.id) ?? null,
    extract: extractMap.get(r.id) ?? null,
  }))
}

export interface NoteSetStatus {
  pipelineStatus: string
  title: string | null
  composer: string[] | null
  lyricist: string[] | null
  arranger: string[] | null
  recordingArtist: string[] | null
  metadata: Record<string, string> | null
}

export async function getNoteSetStatus(noteSetId: string): Promise<NoteSetStatus> {
  const orgId = await requireNoteSetOrgId(noteSetId)
  const row = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: {
      pipelineStatus: true,
      title: true,
      composer: true,
      lyricist: true,
      arranger: true,
      recordingArtist: true,
      metadata: true,
    },
  })
  return {
    pipelineStatus: row?.pipelineStatus ?? "file_processing",
    title: row?.title ?? null,
    composer: row?.composer ?? null,
    lyricist: row?.lyricist ?? null,
    arranger: row?.arranger ?? null,
    recordingArtist: row?.recordingArtist ?? null,
    metadata: (row?.metadata as Record<string, string>) ?? null,
  }
}

export async function kickCleanQueue(): Promise<void> {
  // No-op — processing is now synchronous in /api/ingest
}

export type NoteSetMetadataUpdate = MetadataEdit

export async function updateNoteSetMetadata(
  id: string,
  data: NoteSetMetadataUpdate,
) {
  const orgId = await requireEditableNoteSet(id)
  const seen = await observe(id)
  await saveTypedMetadata(id, orgId, data)
  await recordManualAction({
    action: "set.metadata.edit",
    orgId,
    noteSetId: id,
    seen,
    // Named fields only: `data` is the client's object as sent.
    after: {
      title: data.title,
      composer: data.composer,
      lyricist: data.lyricist,
      arranger: data.arranger,
      recordingArtist: data.recordingArtist,
    },
  })
  revalidatePath("/notesett")
  revalidatePath(`/notesett/${id}`)
}

export async function ignoreFile(fileId: string) {
  const { orgId, noteSetId } = await requireEditableFile(fileId)
  const seen = await observe(noteSetId, [fileId])
  await db.transaction(async (tx) => {
    await tx
      .update(files)
      .set({
        ignoredAt: new Date(),
        ignoredSource: "manual",
        // One verdict per page (lib/page-verdict.ts).
        rescanRequestedAt: null,
        rescanRequestedBy: null,
        pageApprovedAt: null,
        pageApprovedBy: null,
        updatedAt: new Date(),
      })
      .where(eq(files.id, fileId))
    await keepPageInSet(tx, fileId)
  })

  await recordManualAction({ action: "page.ignore", orgId, noteSetId, fileIds: [fileId], seen })
  await refreshVoiceSummary(noteSetId)
  revalidatePath(`/notesett/${noteSetId}`)
}

export async function unignoreFile(fileId: string) {
  const { orgId, noteSetId } = await requireEditableFile(fileId)
  const seen = await observe(noteSetId, [fileId])
  await db.transaction(async (tx) => {
    await tx
      .update(files)
      .set({ ignoredAt: null, ignoredSource: "manual", updatedAt: new Date() })
      .where(eq(files.id, fileId))
    await keepPageInSet(tx, fileId)
  })

  await recordManualAction({ action: "page.unignore", orgId, noteSetId, fileIds: [fileId], seen })
  await refreshVoiceSummary(noteSetId)
  revalidatePath(`/notesett/${noteSetId}`)
}

/**
 * "Trenger ny skann" on a voice or a single page (docs/use-cases.md,
 * *Workflow* → *Rescans*). Flags or clears the given pages of the set. Only
 * a note for the scanner, so it is allowed while the set uploads too: it
 * changes nothing the archive gets. Duplicates are never flagged.
 */
export async function markRescan(
  noteSetId: string,
  fileIds: string[],
  requested: boolean,
): Promise<{ changed: number }> {
  const orgId = await requireNoteSetOrgId(noteSetId)
  const seen = await observe(noteSetId, fileIds)
  const { user } = await withAuth()
  const changed = await setRescanRequested({ noteSetId, fileIds, requested, by: user?.email ?? null })
  await recordManualAction({
    action: "page.rescan.set",
    orgId,
    noteSetId,
    fileIds,
    seen,
    after: { requested, changed },
  })
  revalidatePath(`/notesett/${noteSetId}`)
  revalidatePath("/ny-skann")
  return { changed }
}

/**
 * Page review (docs/use-cases.md, *Workflow* → *Page review*): give one page
 * its verdict (Godkjent, Trenger ny skann, Ignorert) or clear it, from the
 * lightbox's Enter / S / I. Approving and the rescan mark change nothing the
 * archive gets, so they are allowed while the set uploads; ignoring or
 * including a page is not. `useInstead` is the version to use if this one was
 * the set's and is now ignored.
 */
export async function setPageVerdict(
  noteSetId: string,
  fileId: string,
  verdict: PageVerdict | null,
  useInstead?: string,
): Promise<void> {
  const orgId = await requireNoteSetOrgId(noteSetId)
  const { user } = await withAuth()
  const touchesIgnored = verdict === "ignored" || (await isPageIgnored(fileId))
  if (touchesIgnored) await assertNotSyncLocked(orgId, [noteSetId])
  const seen = await observe(noteSetId, [fileId])
  const { ignoredChanged, rescanChanged } = await writePageVerdict({
    noteSetId,
    fileId,
    verdict,
    by: user?.email ?? null,
    useInstead,
  })
  await recordManualAction({
    action: "page.verdict.set",
    orgId,
    noteSetId,
    fileIds: [fileId],
    seen,
    after: { verdict, useInstead: useInstead ?? null, ignoredChanged, rescanChanged },
  })
  if (ignoredChanged) await refreshVoiceSummary(noteSetId)
  revalidatePath(`/notesett/${noteSetId}`)
  if (rescanChanged) revalidatePath("/ny-skann")
}

async function isPageIgnored(fileId: string): Promise<boolean> {
  const row = await db.query.files.findFirst({ where: eq(files.id, fileId), columns: { ignoredAt: true } })
  return row?.ignoredAt != null
}

export async function unlinkDuplicate(fileId: string) {
  const { orgId, noteSetId } = await requireEditableFile(fileId)
  const seen = await observe(noteSetId, [fileId])
  await db
    .update(files)
    .set({ duplicateOfId: null, updatedAt: new Date() })
    .where(eq(files.id, fileId))

  await recordManualAction({ action: "page.duplicate.unlink", orgId, noteSetId, fileIds: [fileId], seen })
  await refreshVoiceSummary(noteSetId)
  revalidatePath(`/notesett/${noteSetId}`)
}

export async function swapDuplicatePrimary(keepFileId: string, demoteFileId: string) {
  // Both files must resolve to the caller's org — and the same note set.
  const keep = await requireEditableFile(keepFileId)
  const demote = await requireEditableFile(demoteFileId)
  if (keep.noteSetId !== demote.noteSetId) throw new Error("Files belong to different note sets")

  const seen = await observe(keep.noteSetId, [keepFileId, demoteFileId])
  await db.transaction((tx) => promoteVersion(tx, keepFileId, demoteFileId))
  await recordManualAction({
    action: "page.duplicate.swap",
    orgId: keep.orgId,
    noteSetId: keep.noteSetId,
    fileIds: [keepFileId, demoteFileId],
    seen,
    after: { keep: keepFileId, demote: demoteFileId },
  })

  await refreshVoiceSummary(keep.noteSetId)
  revalidatePath(`/notesett/${keep.noteSetId}`)
}

/**
 * Apply a manual rotate + crop edit to a file's cleaned image on the server.
 * The fallback path: the lightbox has the browser draw the edit and calls
 * `storeImageEdit`, and comes here only when the browser could not (see
 * docs/spec.md, *Image edits*). Replaces the cleaned/preview blobs in place
 * (raw is left untouched) and nothing more: the page is not read again here
 * (OCR never runs on the web machine) and the set is not re-analysed. The
 * page is stamped `image_edited_at`, the set's page offers the re-run, and
 * that re-run has the workers read the page first (lib/image-edits.ts).
 *
 * `rotation` is in degrees, clockwise, matching CSS `transform: rotate(Xdeg)`
 * so what the editor renders is what sharp produces. `crop` is in pixel
 * coordinates of the *rotated bounding box* (sharp's `.rotate()` expands the
 * bbox to fit), so the client must compute it in that same space
 * (lib/image-edit-geometry.ts).
 */
export async function applyImageEdit(fileId: string, edit: ImageEdit, fallbackReason?: string) {
  const { orgId } = await requireEditableFile(fileId)
  const file = await db.query.files.findFirst({
    where: eq(files.id, fileId),
    with: { noteSet: { columns: { storageMode: true } } },
  })
  if (!file?.cleanedBlobUrl) return
  const seen = await observe(file.noteSetId, [fileId])

  const sharp = (await import("sharp")).default
  const { generateDisplay, generatePreview } = await import("@notegruva/core/preview")

  const storage = getStorage(file.noteSet.storageMode)
  const original = await storage.read(fileId, "cleaned")

  const angle = normalizeRotation(edit.rotation)
  let pipeline = sharp(original)
  if (angle !== 0) {
    pipeline = pipeline.rotate(angle, { background: { r: 255, g: 255, b: 255, alpha: 1 } })
  }
  if (edit.crop) {
    const meta = await sharp(original).metadata()
    pipeline = pipeline.extract(editRegion({ width: meta.width ?? 0, height: meta.height ?? 0 }, edit))
  }
  const cleanedBuffer = await pipeline.png().toBuffer()
  const [previewBuffer, displayBuffer] = await Promise.all([
    generatePreview(cleanedBuffer, PREVIEW_WIDTH),
    generateDisplay(cleanedBuffer),
  ])

  await storeEditedImages(storage, fileId, cleanedBuffer, previewBuffer, displayBuffer)
  await recordManualAction({
    action: "page.image.edit",
    orgId,
    noteSetId: file.noteSetId,
    fileIds: [fileId],
    seen,
    after: {
      rotation: angle,
      crop: edit.crop,
      madeBy: "server",
      // Why the browser did not make it (lib/image-edit-save.ts), for the log.
      ...(fallbackReason ? { fallbackReason: String(fallbackReason).slice(0, 200) } : {}),
    },
  })
  revalidatePath(`/notesett/${file.noteSetId}`)
}

export type StoreImageEditResult =
  | { stored: true }
  /** Nothing was stored; the caller has the server make the image instead
   *  (`applyImageEdit`). */
  | { stored: false; reason: string }

/**
 * Store a rotate + crop edit the browser already drew (lib/image-edit-render.ts):
 * the full-size cleaned PNG, the 1600 px display image and the 600 px preview. The web machine only
 * checks and stores them, so an edit costs it no image work (docs/spec.md,
 * *Image edits* and *Fast requests on the web machine*). The checks read
 * headers only: whole PNG (and WebP) files of exactly the size the edit of
 * the stored image gives (lib/image-edit-upload.ts). A preview or display
 * image the browser could only write as PNG (Safari) is turned into WebP
 * here, at most 1600 px wide.
 * When a check fails nothing is stored and the answer says so, and the
 * lightbox falls back to `applyImageEdit`. Access is checked like there; a
 * refusal throws.
 */
export async function storeImageEdit(form: FormData): Promise<StoreImageEditResult> {
  const fileId = form.get(IMAGE_EDIT_FIELDS.fileId)
  if (typeof fileId !== "string" || !fileId) return { stored: false, reason: "no file id" }
  const { orgId } = await requireEditableFile(fileId)
  const edit = parseImageEdit(form.get(IMAGE_EDIT_FIELDS.edit))
  if (!edit) return { stored: false, reason: "bad edit" }
  const cleanedFile = form.get(IMAGE_EDIT_FIELDS.cleaned)
  const previewFile = form.get(IMAGE_EDIT_FIELDS.preview)
  const displayFile = form.get(IMAGE_EDIT_FIELDS.display)
  if (!(cleanedFile instanceof Blob) || !(previewFile instanceof Blob) || !(displayFile instanceof Blob)) {
    return { stored: false, reason: "missing image" }
  }
  if (
    cleanedFile.size > MAX_EDIT_UPLOAD_BYTES ||
    previewFile.size > MAX_PREVIEW_UPLOAD_BYTES ||
    displayFile.size > MAX_DISPLAY_UPLOAD_BYTES
  ) {
    return { stored: false, reason: "image too big" }
  }

  const file = await db.query.files.findFirst({
    where: eq(files.id, fileId),
    with: { noteSet: { columns: { storageMode: true } } },
  })
  if (!file?.cleanedBlobUrl) return { stored: false, reason: "no stored image" }
  // The browser drew the copy it had. When the page changed since (another
  // tab's edit, a new scan), the server edits the current image instead.
  const base = form.get(IMAGE_EDIT_FIELDS.base)
  if (typeof base === "string" && file.updatedAt && Number(base) !== file.updatedAt.getTime()) {
    return { stored: false, reason: "page changed since the editor opened" }
  }
  const storage = getStorage(file.noteSet.storageMode)
  const [head, cleanedBytes, previewBytes, displayBytes] = await Promise.all([
    storage.readHead(fileId, "cleaned", 64),
    cleanedFile.arrayBuffer(),
    previewFile.arrayBuffer(),
    displayFile.arrayBuffer(),
  ])
  // Not a PNG: a blank page keeps its upload as it came (clean/index.ts).
  const source = readPngSize(head, false)
  if (!source) return { stored: false, reason: "stored image has no PNG header" }

  const cleaned = Buffer.from(cleanedBytes)
  let preview: Buffer = Buffer.from(previewBytes)
  let display: Buffer = Buffer.from(displayBytes)
  const check = checkImageEditUpload({ source, edit, cleaned, preview, display })
  if (!check.ok) {
    log.warn("browser image edit refused, the server makes it", { fileId, reason: check.reason })
    return { stored: false, reason: check.reason }
  }
  const seen = await observe(file.noteSetId, [fileId])
  if (check.previewFormat === "png" || check.displayFormat === "png") {
    // At most PREVIEW_WIDTH and DISPLAY_WIDTH wide (checked), so small images.
    const { generateDisplay, generatePreview } = await import("@notegruva/core/preview")
    if (check.previewFormat === "png") preview = await generatePreview(preview, PREVIEW_WIDTH)
    if (check.displayFormat === "png") display = await generateDisplay(display)
  }

  await storeEditedImages(storage, fileId, cleaned, preview, display)
  await recordManualAction({
    action: "page.image.edit",
    orgId,
    noteSetId: file.noteSetId,
    fileIds: [fileId],
    seen,
    after: { rotation: normalizeRotation(edit.rotation), crop: edit.crop, madeBy: "browser" },
  })
  revalidatePath(`/notesett/${file.noteSetId}`)
  return { stored: true }
}

/** Stores the three images of an edit and stamps the page; both edit paths
 *  end here, then record the action. */
async function storeEditedImages(
  storage: BlobStorage,
  fileId: string,
  cleaned: Buffer,
  preview: Buffer,
  display: Buffer,
) {
  const [cleanedUrl, previewUrl, displayUrl] = await Promise.all([
    storage.upload(fileId, "cleaned", cleaned),
    storage.upload(fileId, "preview", preview),
    storage.upload(fileId, "display", display),
  ])

  await db
    .update(files)
    .set({
      cleanedBlobUrl: cleanedUrl,
      previewBlobUrl: previewUrl,
      displayBlobUrl: displayUrl,
      // The approval was for the image as it was (lib/page-verdict.ts).
      pageApprovedAt: null,
      pageApprovedBy: null,
      imageEditedAt: imageEditStamp,
      updatedAt: new Date(),
    })
    .where(eq(files.id, fileId))
}

export async function rerunVisionOcr(fileId: string) {
  const { orgId } = await requireEditableFile(fileId)
  // "Vision" is the AI model: nothing to run for an org that has not opted in.
  if (!(await orgHasFeature(orgId, "ai"))) return
  const file = await db.query.files.findFirst({
    where: eq(files.id, fileId),
    columns: { noteSetId: true, cleanedBlobUrl: true },
  })
  if (!file?.cleanedBlobUrl) return
  const seen = await observe(file.noteSetId, [fileId])

  // A worker reads the page with the vision model (lib/rerun-pages.ts): the
  // web machine runs no OCR. The page shows as processing; the set's status
  // is left alone, since the drain's ready-check only analyses the set again
  // when its last run ended well (after a failed run it waits for a re-run
  // by hand, and a status set here would never be cleared).
  const { queuePagesForRerun } = await import("@/lib/rerun-pages")
  const queued = await queuePagesForRerun(file.noteSetId, [fileId], "vision")
  if (queued.length > 0) {
    const { kickProcessing } = await import("@/lib/ingest-kick")
    await kickProcessing(file.noteSetId, orgId)
  }

  await recordManualAction({ action: "page.ocr.rerun", orgId, noteSetId: file.noteSetId, fileIds: [fileId], seen })
  revalidatePath(`/notesett/${file.noteSetId}`)
}

/**
 * Re-run only the note-set-level pipeline (dedupe → analyze → store)
 * using existing extract results. Does NOT re-run file-level stages.
 */
export async function rerunAnalysis(noteSetId: string) {
  const orgId = await requireEditableNoteSet(noteSetId)
  const seen = await observe(noteSetId)
  // Flip the pipeline status first so the client's polling sees a
  // non-terminal state before it has a chance to overwrite the optimistic
  // client state back to "done".
  await db
    .update(noteSets)
    .set({ pipelineStatus: "deduping", updatedAt: new Date() })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
  await recordManualAction({ action: "set.reanalyze", orgId, noteSetId, seen })

  revalidatePath(`/notesett/${noteSetId}`)

  const { rerunNoteSetPipeline } = await import("@/lib/reprocess")
  rerunNoteSetPipeline(noteSetId, orgId).catch((err) => {
    log.error("reanalysis failed", err, { noteSetId })
  })
}

/** "Avbryt behandling": stop every kind of processing of the set (lib/reprocess.ts). */
export async function abortPipeline(noteSetId: string) {
  const orgId = await requireEditableNoteSet(noteSetId)
  const seen = await observe(noteSetId)
  const { abortNoteSetProcessing } = await import("@/lib/reprocess")
  const stoppedPages = await abortNoteSetProcessing(noteSetId, orgId)
  log.info("processing aborted", { noteSetId, stoppedPages })
  await recordManualAction({ action: "set.abort", orgId, noteSetId, seen, after: { stoppedPages } })

  revalidatePath(`/notesett/${noteSetId}`)
  return { stoppedPages }
}

export async function updatePageCategory(
  fileId: string,
  category: "overview" | "instrument" | "cover" | "score" | null,
): Promise<{ reanalysisTriggered: boolean }> {
  const { orgId } = await requireEditableFile(fileId)
  const file = await db.query.files.findFirst({ where: eq(files.id, fileId) })
  if (!file) return { reanalysisTriggered: false }

  const previousCategory = file.pageCategory
  const seen = await observe(file.noteSetId, [fileId])

  await db
    .update(files)
    .set({
      pageCategory: category,
      pageCategorySource: category ? "manual" : null,
      // Clear instrument assignment if changing away from "instrument"
      ...(category !== "instrument"
        ? { assignedInstrument: null, assignedInstrumentSource: null }
        : {}),
      // A category picked by hand, or handed back to analysis: the page is
      // no longer "taken off its voice" (lib/voice-unassigned.ts).
      voiceUnassignedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(files.id, fileId))

  await recordManualAction({
    action: "page.category.set",
    orgId,
    noteSetId: file.noteSetId,
    fileIds: [fileId],
    seen,
    after: { category },
  })

  // Update coverFileId on the note set
  if (category === "cover") {
    await db
      .update(noteSets)
      .set({ coverFileId: fileId, updatedAt: new Date() })
      .where(eq(noteSets.id, file.noteSetId))
  } else if (previousCategory === "cover") {
    const noteSet = await db.query.noteSets.findFirst({
      where: eq(noteSets.id, file.noteSetId),
      columns: { coverFileId: true },
    })
    if (noteSet?.coverFileId === fileId) {
      await db
        .update(noteSets)
        .set({ coverFileId: null, updatedAt: new Date() })
        .where(eq(noteSets.id, file.noteSetId))
    }
  }

  // Trigger a re-analysis when overview changes so instrument groupings update
  const overviewChanged =
    (category === "overview" && previousCategory !== "overview") ||
    (category !== "overview" && previousCategory === "overview")

  if (overviewChanged) {
    // Clear auto-assigned categories on other files (preserve manual)
    await db
      .update(files)
      .set({
        pageCategory: null,
        pageCategorySource: null,
        assignedInstrument: null,
        assignedInstrumentSource: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(files.noteSetId, file.noteSetId),
          sql`${files.id} != ${fileId}`,
          sql`(${files.pageCategorySource} IS NULL OR ${files.pageCategorySource} = 'auto')`,
        ),
      )

    await db
      .update(noteSets)
      .set({ pipelineStatus: "file_processing", updatedAt: new Date() })
      .where(eq(noteSets.id, file.noteSetId))

    revalidatePath(`/notesett/${file.noteSetId}`)

    // Fire-and-forget: re-run the note-set pipeline
    const { rerunNoteSetPipeline } = await import("@/lib/reprocess")
    rerunNoteSetPipeline(file.noteSetId, orgId).catch((err) => {
      log.error("reanalysis after overview change failed", err, { noteSetId: file.noteSetId })
    })

    return { reanalysisTriggered: true }
  }

  await refreshVoiceSummary(file.noteSetId)
  revalidatePath(`/notesett/${file.noteSetId}`)
  return { reanalysisTriggered: false }
}

export async function updateAssignedInstrument(
  fileId: string,
  instrument: { name: string; key: string; voice: number; clef?: string; label?: string; part?: string } | null,
) {
  const { orgId } = await requireEditableFile(fileId)
  const file = await db.query.files.findFirst({ where: eq(files.id, fileId) })
  if (!file) return
  const seen = await observe(file.noteSetId, [fileId])

  // `label` is the printed label of a shared part (docs/spec.md, *Shared
  // parts*); it comes from the row picked for the page. A voice made by
  // hand takes the label and the section stored for it in the set, so every
  // page of it is named and grouped the same way (lib/custom-voice.ts).
  const custom = instrument ? await loadStoredCustomVoice(file.noteSetId, instrument) : null
  const label = (custom?.label ?? instrument?.label)?.trim().slice(0, 200) || undefined
  const enriched = instrument
    ? { ...instrument, label, group: voiceGroupOf({ name: instrument.name, group: custom?.group }) }
    : null

  await db
    .update(files)
    .set({
      assignedInstrument: enriched,
      assignedInstrumentSource: enriched ? "manual" : null,
      // If assigning an instrument, ensure page category is "instrument"
      ...(enriched && file.pageCategory !== "instrument"
        ? { pageCategory: "instrument", pageCategorySource: "manual" }
        : {}),
      // Back on a voice, so no longer "taken off its voice".
      ...(enriched ? { voiceUnassignedAt: null } : {}),
      // A hidden version placed on a voice ("Flytt denne versjonen til en
      // stemme…" in the lightbox) is a page of its own from now on: the
      // pipeline paired it with a page it is not (Trombone 2 hidden behind
      // Trombone 1). A re-run can pair it again only if the parser misreads
      // its label: two pages whose own labels name other voices are never
      // paired (dedupe-stage.ts, `hasDistinctInstruments`).
      ...(enriched && file.duplicateOfId ? { duplicateOfId: null } : {}),
      // A place set by hand was a place in the old voice's row (lib/page-order.ts).
      cleanAnalysis: sql`${files.cleanAnalysis} #- '{pageOrder,manual}'`,
      updatedAt: new Date(),
    })
    .where(eq(files.id, fileId))

  await recordManualAction({
    action: "page.voice.set",
    orgId,
    noteSetId: file.noteSetId,
    fileIds: [fileId],
    seen,
    after: { instrument: enriched, ...(enriched && file.duplicateOfId ? { unlinkedFrom: file.duplicateOfId } : {}) },
  })
  await refreshVoiceSummary(file.noteSetId)
  revalidatePath(`/notesett/${file.noteSetId}`)
}

/**
 * Take a page off its voice ("Flytt til Ukategorisert" in the voice list). The empty category
 * is the person's, so analysis leaves the page without a voice from now on.
 * The time is stamped because the person spoke about the page, not this one
 * scan: only a scan made after this moment is read as a new page and takes
 * its place, a copy that is already there does not bring the voice back
 * (lib/voice-unassigned.ts, run-dedupe.ts).
 */
export async function unassignVoicePage(fileId: string) {
  const { orgId } = await requireEditableFile(fileId)
  const file = await db.query.files.findFirst({ where: eq(files.id, fileId) })
  if (!file) return
  const seen = await observe(file.noteSetId, [fileId])

  const now = new Date()
  await db
    .update(files)
    .set({
      pageCategory: null,
      pageCategorySource: "manual",
      assignedInstrument: null,
      assignedInstrumentSource: null,
      voiceUnassignedAt: now,
      updatedAt: now,
    })
    .where(eq(files.id, fileId))

  await recordManualAction({ action: "page.voice.unassign", orgId, noteSetId: file.noteSetId, fileIds: [fileId], seen })
  await refreshVoiceSummary(file.noteSetId)
  revalidatePath(`/notesett/${file.noteSetId}`)
}

/**
 * Put a voice's pages in an order by hand. No screen calls this today: page
 * order is derived (docs/spec.md, *Page order within a voice*) and reordering
 * by hand is not offered (docs/use-cases.md, UC-6). Kept as the one writer of
 * the `pageOrder.manual` mark that `lib/page-order.ts` and re-analysis still
 * honour on pages marked earlier, and that their tests set through it.
 */
export async function reorderVoicePages(fileIds: string[]) {
  if (fileIds.length < 2) return

  const current = await db
    .select({ id: files.id, sortOrder: files.sortOrder, noteSetId: files.noteSetId })
    .from(files)
    .where(inArray(files.id, fileIds))

  if (current.length !== fileIds.length) return
  const noteSetId = current[0].noteSetId
  if (!current.every((r) => r.noteSetId === noteSetId)) return
  const orgId = await requireEditableNoteSet(noteSetId)
  const seen = await observe(noteSetId, fileIds)

  // Reassign existing sortOrder values to the new order so pages outside this
  // voice keep their relative positions.
  const sortedValues = current.map((r) => r.sortOrder).sort((a, b) => a - b)
  for (let i = 0; i < fileIds.length; i++) {
    await db
      .update(files)
      .set({
        sortOrder: sortedValues[i],
        // The person's order now beats what the pages print (lib/page-order.ts).
        // Only on a page that has its analysis: readers expect the whole object.
        cleanAnalysis: sql`case when jsonb_typeof(${files.cleanAnalysis}) = 'object' then jsonb_set(${files.cleanAnalysis}, '{pageOrder}', coalesce(${files.cleanAnalysis} -> 'pageOrder', '{}'::jsonb) || '{"manual":true}'::jsonb) else ${files.cleanAnalysis} end`,
        updatedAt: new Date(),
      })
      .where(eq(files.id, fileIds[i]))
  }

  await recordManualAction({ action: "page.reorder", orgId, noteSetId, fileIds, seen, after: { order: fileIds } })
  revalidatePath(`/notesett/${noteSetId}`)
}

export async function resetFileToAuto(fileId: string) {
  const { orgId } = await requireEditableFile(fileId)
  const file = await db.query.files.findFirst({ where: eq(files.id, fileId) })
  if (!file) return
  const seen = await observe(file.noteSetId, [fileId])

  await db
    .update(files)
    .set({
      pageCategory: null,
      pageCategorySource: null,
      assignedInstrument: null,
      assignedInstrumentSource: null,
      voiceUnassignedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(files.id, fileId))

  await recordManualAction({ action: "page.reset-to-auto", orgId, noteSetId: file.noteSetId, fileIds: [fileId], seen })
  await refreshVoiceSummary(file.noteSetId)
  revalidatePath(`/notesett/${file.noteSetId}`)
}

export async function updateExpectedInstruments(
  noteSetId: string,
  instruments: Array<{
    name: string
    key: string
    voice: number
    group?: string
    clef?: "treble" | "bass" | "c" | "percussion"
    part?: string
    raw?: string
    source?: "overview" | "overview-variant" | "scan-only" | "manual"
  }>,
) {
  const orgId = await requireEditableNoteSet(noteSetId)
  const seen = await observe(noteSetId)
  const previous = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { expectedInstruments: true },
  })
  await db
    .update(noteSets)
    .set({
      expectedInstruments: instruments.length > 0 ? instruments : null,
      updatedAt: new Date(),
    })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

  await recordManualAction({
    action: "set.expected-voices.edit",
    orgId,
    noteSetId,
    seen,
    after: { instruments, previous: previous?.expectedInstruments ?? null },
  })
  await refreshVoiceSummary(noteSetId)
  revalidatePath(`/notesett/${noteSetId}`)
}

/** What "Ny stemme" did, or why not. A refusal is a value, not a throw: a
 *  thrown message never reaches the user in production. */
export type CreateVoiceActionResult = { ok: true } | { ok: false; error: string }

const CREATE_VOICE_ERROR = {
  name: "Skriv et navn på stemmen.",
  group: "Velg hvilken seksjon stemmen hører til.",
  "not-found": "Fant ikke siden. Last inn siden på nytt og prøv igjen.",
} as const

/**
 * "Ny stemme" for one page (docs/spec.md, *Voices made by hand*): the page
 * goes on the voice the typed name means. That is a voice the set already
 * has, a normal instrument voice when the parser reads the name as one, and
 * otherwise a new voice named as typed, in the chosen section.
 */
export async function createVoice(
  fileId: string,
  voice: { name: string; group?: string | null; asTyped?: boolean },
): Promise<CreateVoiceActionResult> {
  if (typeof voice.name !== "string" || voice.name.length > 1000) return { ok: false, error: CREATE_VOICE_ERROR.name }
  const { orgId, noteSetId } = await requireEditableFile(fileId)
  const seen = await observe(noteSetId, [fileId])
  const result = await createVoiceForPage({
    orgId,
    noteSetId,
    fileId,
    name: voice.name,
    group: isGroupKey(voice.group) ? voice.group : null,
    asTyped: voice.asTyped === true,
  })
  if (!result.ok) return { ok: false, error: CREATE_VOICE_ERROR[result.reason] }
  await recordManualAction({
    action: "voice.create",
    orgId,
    noteSetId,
    fileIds: [fileId],
    seen,
    after: { name: voice.name, kind: result.kind, instrument: result.instrument },
  })
  await refreshVoiceSummary(noteSetId)
  revalidatePath(`/notesett/${noteSetId}`)
  return { ok: true }
}

/**
 * "Fjern stemmen" on a hand-made voice with no pages: take it out of the
 * set's voice list.
 */
export async function removeVoice(noteSetId: string, voice: VoiceFields): Promise<void> {
  if (!voiceOk(voice)) throw new Error("Invalid voice")
  const orgId = await requireEditableNoteSet(noteSetId)
  const seen = await observe(noteSetId)
  await removeManualVoice(orgId, noteSetId, voice)
  await recordManualAction({ action: "voice.remove", orgId, noteSetId, seen, after: { voice } })
  await refreshVoiceSummary(noteSetId)
  revalidatePath(`/notesett/${noteSetId}`)
}

type VoiceFields = { name: string; key?: string; voice?: number; clef?: string; part?: string }

// The client sends these, so keep the stored keys and log rows to sizes a
// real voice has.
const shortText = (s: string | undefined, max: number) => (s ?? "").length <= max
const voiceOk = (v: VoiceFields) => shortText(v.name, 100) && shortText(v.key, 20) && shortText(v.clef, 20) && shortText(v.part, 20)

interface VoiceEdit {
  instrument: { name: string; key: string; voice: number; clef?: string; group?: string; part?: string }
  pageVoices: VoiceFields[]
  detectedName: string
  overviewRaw: string | null
}

function voiceEditOk(v: VoiceEdit): boolean {
  return (
    voiceOk(v.instrument) &&
    v.pageVoices.length <= 20 &&
    v.pageVoices.every(voiceOk) &&
    shortText(v.detectedName, 1000) &&
    shortText(v.overviewRaw ?? "", 1000)
  )
}

/**
 * "Gi stemmen nytt navn": the member's name for one voice, or back to the
 * detected one when `name` is empty. Logged as parser feedback
 * (lib/voice-rename.ts).
 *
 * With `otherVoices` (the set's other voices as their rows show them), a new
 * name is first checked against them and against the names the org's other
 * sets gave the voice (lib/voice-similar.ts). On a match nothing is saved and
 * the matches come back, so the member can merge, take the library's name,
 * or send the same name again without `otherVoices` to keep it.
 */
export async function renameVoice(
  noteSetId: string,
  voice: VoiceEdit & { name: string; otherVoices?: SetVoice[] },
): Promise<RenameResult> {
  const others = voice.otherVoices
  if (
    !voiceEditOk(voice) ||
    !shortText(voice.name, 1000) ||
    (others !== undefined && (others.length > 200 || !others.every((o) => voiceOk(o.instrument) && shortText(o.heading, 1000))))
  ) {
    throw new Error("Invalid voice rename")
  }
  const orgId = await requireEditableNoteSet(noteSetId)

  const typed = normalizeVoiceName(voice.name)
  if (others && typed !== null && typed !== normalizeVoiceName(voice.detectedName)) {
    const sameSet = findSameSetVoices(typed, voice.instrument, others)
    const library = suggestLibraryNames(
      typed,
      voiceMeant(typed, voice.instrument),
      await otherSetsVoiceNames(orgId, noteSetId),
    )
    if (sameSet.length > 0 || library.length > 0) return { saved: false, sameSet, library }
  }

  const seen = await observe(noteSetId)
  await saveVoiceName({
    orgId,
    noteSetId,
    instrument: voice.instrument,
    pageVoices: voice.pageVoices,
    name: voice.name,
    detectedName: voice.detectedName,
    overviewRaw: voice.overviewRaw,
  })
  await recordManualAction({
    action: "voice.rename",
    orgId,
    noteSetId,
    seen,
    after: {
      name: voice.name,
      instrument: voice.instrument,
      detectedName: voice.detectedName,
      overviewRaw: voice.overviewRaw,
    },
  })
  revalidatePath(`/notesett/${noteSetId}`)
  return { saved: true }
}

/**
 * "Flytt sidene dit": a rename showed the voice is another voice of the set,
 * so its pages move there instead (lib/voice-rename.ts, `mergeVoice`).
 */
export async function mergeVoiceInto(
  noteSetId: string,
  voice: VoiceEdit & { fileIds: string[]; target: VoiceFields; targetName: string },
): Promise<void> {
  if (
    !voiceEditOk(voice) ||
    !voiceOk(voice.target) ||
    !shortText(voice.targetName, 1000) ||
    voice.fileIds.length > 500
  ) {
    throw new Error("Invalid voice merge")
  }
  const orgId = await requireEditableNoteSet(noteSetId)
  const seen = await observe(noteSetId, voice.fileIds)
  await mergeVoice({
    orgId,
    noteSetId,
    instrument: voice.instrument,
    pageVoices: voice.pageVoices,
    fileIds: voice.fileIds,
    target: voice.target,
    targetName: voice.targetName,
    detectedName: voice.detectedName,
    overviewRaw: voice.overviewRaw,
  })
  await recordManualAction({
    action: "voice.merge",
    orgId,
    noteSetId,
    fileIds: voice.fileIds,
    seen,
    after: {
      instrument: voice.instrument,
      detectedName: voice.detectedName,
      target: voice.target,
      targetName: voice.targetName,
    },
  })
  await refreshVoiceSummary(noteSetId)
  revalidatePath(`/notesett/${noteSetId}`)
}

export async function updateCoverFile(noteSetId: string, fileId: string | null) {
  const orgId = await requireEditableNoteSet(noteSetId)
  const seen = await observe(noteSetId, fileId ? [fileId] : [])
  if (fileId) {
    // Set the file's category to "cover" — scope to the verified note set so a
    // foreign file id can't be smuggled in.
    await db
      .update(files)
      .set({
        pageCategory: "cover",
        pageCategorySource: "manual",
        voiceUnassignedAt: null,
        updatedAt: new Date(),
      })
      .where(and(eq(files.id, fileId), eq(files.noteSetId, noteSetId)))
  }

  await db
    .update(noteSets)
    .set({ coverFileId: fileId, updatedAt: new Date() })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))

  await recordManualAction({
    action: "set.cover.set",
    orgId,
    noteSetId,
    fileIds: fileId ? [fileId] : [],
    seen,
    after: { coverFileId: fileId },
  })

  // A page made the cover leaves whatever voice it was counted under.
  await refreshVoiceSummary(noteSetId)
  revalidatePath(`/notesett/${noteSetId}`)
}

/**
 * A member opened the set's page: stamps `last_opened_at`, which clears the
 * "Ny" / "Nye sider" marker on the home page and in the files view
 * (lib/new-marker.ts). Leaves `updated_at` alone, since that drives ordering.
 */
export async function markNoteSetOpened(noteSetId: string): Promise<void> {
  const orgId = await requireNoteSetOrgId(noteSetId)
  await db
    .update(noteSets)
    .set({ lastOpenedAt: new Date() })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
}

export interface NoteSetApproval {
  approvedAt: string
  approvedBy: string | null
}

/**
 * "Godkjenn": a member has looked the set over and signs it off, which is
 * what allows the sync (docs/use-cases.md, *Workflow* → *5*). Any member may
 * approve; the sync itself stays director-only. Allowed with missing voices
 * too: the director may know the ensemble has no such part. Refused while
 * the pipeline is still running, since the pages are about to change.
 * The approval is stamped, not flagged: pages that arrive later make it
 * stale on their own (lib/note-set-status.ts).
 */
export async function approveNoteSet(noteSetId: string): Promise<NoteSetApproval> {
  const orgId = await requireEditableNoteSet(noteSetId)
  const set = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { pipelineStatus: true, reviewReason: true },
  })
  if (!set) throw new Error("Fant ikke notesettet")
  if (set.pipelineStatus !== "done") throw new Error("Vent til notesettet er ferdig behandlet")
  if (set.reviewReason) throw new Error("Avgjør først hvor sidene hører hjemme")
  if ((await countPendingImageEdits(noteSetId)) > 0) throw new Error(PENDING_IMAGE_EDITS_REASON)

  const { user } = await withAuth()
  const seen = await observe(noteSetId)
  const approvedAt = new Date()
  const approvedBy = user?.email ?? null
  await db
    .update(noteSets)
    .set({ approvedAt, approvedBy, updatedAt: approvedAt })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
  await recordManualAction({ action: "set.approve", orgId, noteSetId, seen })
  revalidatePath("/notesett")
  revalidatePath("/filer")
  revalidatePath(`/notesett/${noteSetId}`)
  return { approvedAt: approvedAt.toISOString(), approvedBy }
}

/**
 * "Gi tilbakemelding": any member mails the Notegruva team about this set
 * (docs/use-cases.md, UC-9). Nothing is stored, so a failed send throws and
 * the dialog keeps the text for another try.
 */
export async function sendFeedback(noteSetId: string, message: string): Promise<void> {
  const orgId = await requireNoteSetOrgId(noteSetId)
  const text = message.trim()
  if (!text) throw new Error("Skriv en tilbakemelding først")
  if (text.length > FEEDBACK_MAX_LENGTH) {
    throw new Error(`Tilbakemeldingen kan være på inntil ${FEEDBACK_MAX_LENGTH} tegn`)
  }

  const { user } = await withAuth()
  if (!user) throw new Error("Ikke innlogget")
  const set = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { title: true },
  })
  try {
    await sendNoteSetFeedback({
      noteSetId,
      noteSetTitle: set?.title ?? null,
      orgId,
      orgName: await getOrganizationName(orgId),
      userName: [user.firstName, user.lastName].filter(Boolean).join(" "),
      userEmail: user.email,
      message: text,
    })
  } catch (err) {
    mailLog.error("feedback mail failed", err, { noteSetId, orgId })
    throw new Error("Tilbakemeldingen ble ikke sendt. Prøv igjen om litt.")
  }
  // Only that feedback was sent: the text itself is still not stored (UC-9).
  await recordManualAction({
    action: "set.feedback",
    orgId,
    noteSetId,
    seen: await observe(noteSetId),
    after: { length: text.length },
  })
}

/** "Fjern godkjenning": back to review. */
export async function unapproveNoteSet(noteSetId: string): Promise<void> {
  const orgId = await requireEditableNoteSet(noteSetId)
  const seen = await observe(noteSetId)
  await db
    .update(noteSets)
    .set({ approvedAt: null, approvedBy: null, updatedAt: new Date() })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
  await recordManualAction({ action: "set.unapprove", orgId, noteSetId, seen })
  revalidatePath("/notesett")
  revalidatePath("/filer")
  revalidatePath(`/notesett/${noteSetId}`)
}

export async function deleteFile(fileId: string) {
  // Out-of-org (or missing) files read as not found, like every file action.
  const { orgId } = await requireEditableFile(fileId)
  const file = await db.query.files.findFirst({
    where: eq(files.id, fileId),
    with: { noteSet: { columns: { storageMode: true } } },
  })

  if (!file) return
  const seen = await observe(file.noteSetId, [fileId])

  const urls = [file.rawBlobUrl, file.cleanedBlobUrl, file.previewBlobUrl, file.displayBlobUrl].filter(
    (u): u is string => u != null,
  )
  // A page that failed early can have an original and nothing else.
  if (urls.length > 0 || file.originalExpiresAt) {
    const storage = getStorage(urls[0] ? detectModeFromUrl(urls[0]) : file.noteSet.storageMode)
    await storage.deleteByUrls([
      ...urls,
      ...(file.originalExpiresAt ? [storage.getUrl(fileId, "original")] : []),
      // What the OMR service read from the page goes with it.
      ...(await barFactsUrls([fileId], storage)),
    ])
  }

  await db.delete(stageRuns).where(eq(stageRuns.fileId, fileId))
  await db.delete(files).where(eq(files.id, fileId))
  await recordManualAction({
    action: "page.delete",
    orgId,
    noteSetId: file.noteSetId,
    fileIds: [fileId],
    seen,
    after: { status: file.status },
  })
  await refreshVoiceSummary(file.noteSetId)
  revalidatePath(`/notesett/${file.noteSetId}`)
  revalidatePath("/filer")
}

/**
 * "Del opp" on the split analysis suggested (lib/split-suggestion.ts): the
 * largest piece keeps this set, every other piece becomes a new set, and all
 * of them are analyzed again. Returns the new sets.
 */
export async function applySplitSuggestion(
  noteSetId: string,
): Promise<Array<{ targetId: string; moved: number }>> {
  const orgId = await requireEditableNoteSet(noteSetId)
  const { applySplitSuggestion: apply } = await import("@/lib/note-set-split")
  const seen = await observe(noteSetId)
  const suggestion = await storedSplitSuggestion(orgId, noteSetId)
  const results = await apply(orgId, noteSetId)
  await recordManualAction({ action: "set.split.apply", orgId, noteSetId, seen, after: { suggestion, results } })
  revalidatePath("/notesett")
  revalidatePath("/filer")
  revalidatePath(`/notesett/${noteSetId}`)
  for (const r of results) revalidatePath(`/notesett/${r.targetId}`)
  return results
}

/** The split analysis suggested, copied to the action log before it is used. */
async function storedSplitSuggestion(orgId: string, noteSetId: string): Promise<unknown> {
  const row = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { splitSuggestion: true },
  })
  return row?.splitSuggestion ?? null
}

/** "Avvis" on that suggestion: not shown again for this set. */
export async function dismissSplitSuggestion(noteSetId: string): Promise<void> {
  const orgId = await requireEditableNoteSet(noteSetId)
  const { dismissSplitSuggestion: dismiss } = await import("@/lib/note-set-split")
  const seen = await observe(noteSetId)
  const suggestion = await storedSplitSuggestion(orgId, noteSetId)
  await dismiss(orgId, noteSetId)
  await recordManualAction({ action: "set.split.dismiss", orgId, noteSetId, seen, after: { suggestion } })
  revalidatePath(`/notesett/${noteSetId}`)
}

export type MovePagesTarget = { kind: "new" } | { kind: "existing"; noteSetId: string }

/**
 * "Flytt til…": move the picked pages of this set to a new note set, or into
 * another one (lib/note-set-split.ts). Both sets are analyzed again. Returns
 * the set the pages are in now, so the page can link to it.
 */
export async function movePagesToNoteSet(
  noteSetId: string,
  fileIds: string[],
  target: MovePagesTarget,
): Promise<{ targetId: string; moved: number }> {
  const orgId = await requireEditableNoteSet(noteSetId)
  if (target.kind === "existing") await assertNotSyncLocked(orgId, [target.noteSetId])
  const { movePages } = await import("@/lib/note-set-split")
  const seen = await observe(noteSetId, fileIds)
  const result = await movePages(orgId, noteSetId, fileIds, target)
  await recordManualAction({
    action: "pages.move",
    orgId,
    noteSetId,
    fileIds,
    seen,
    after: { target: target.kind, targetId: result.targetId, moved: result.moved },
  })
  revalidatePath("/notesett")
  revalidatePath("/filer")
  revalidatePath(`/notesett/${noteSetId}`)
  revalidatePath(`/notesett/${result.targetId}`)
  return result
}

/**
 * "Flytt til usorterte": the picked pages leave this set for the staging
 * area (lib/note-set-split.ts, `movePagesToStaging`), where a person or a
 * later scan places them. This set is analyzed again, or deleted when every
 * page went; then the action redirects to the staging area and never
 * returns. The redirect must happen here, not in the browser: an action
 * that revalidates re-renders the page it was called from, and that page
 * is a 404 once the set is gone.
 */
export async function movePagesToStaging(
  noteSetId: string,
  fileIds: string[],
): Promise<{ moved: number }> {
  const orgId = await requireEditableNoteSet(noteSetId)
  const { movePagesToStaging: move } = await import("@/lib/note-set-split")
  const seen = await observe(noteSetId, fileIds)
  const { moved, sourceDeleted } = await move(orgId, noteSetId, fileIds)
  await recordManualAction({
    action: "pages.move-to-staging",
    orgId,
    noteSetId,
    fileIds,
    seen,
    after: { moved, sourceDeleted },
  })
  revalidatePath("/notesett")
  revalidatePath("/filer")
  if (sourceDeleted) redirect(STAGING_HREF)
  revalidatePath(`/notesett/${noteSetId}`)
  return { moved }
}

/**
 * "Slett notesett" in the set's menu: deletes the set (`deleteNoteSet`) and
 * redirects to the list (see `movePagesToStaging` for why the redirect must
 * happen here).
 */
export async function deleteNoteSetAndLeave(noteSetId: string): Promise<never> {
  await deleteNoteSet(noteSetId)
  redirect("/notesett")
}

/**
 * "Flytt til usorterte" in the set's menu: every page goes to the staging
 * area, this set is deleted (lib/note-set-split.ts, `moveNoteSetToStaging`),
 * and the action redirects there (see `movePagesToStaging` for why).
 */
export async function moveNoteSetToStaging(noteSetId: string): Promise<never> {
  const orgId = await requireEditableNoteSet(noteSetId)
  const { moveNoteSetToStaging: move } = await import("@/lib/note-set-split")
  const seen = await observe(noteSetId)
  await move(orgId, noteSetId)
  await recordManualAction({ action: "set.move-to-staging", orgId, noteSetId, seen })
  revalidatePath("/notesett")
  revalidatePath("/filer")
  redirect(STAGING_HREF)
}

/**
 * "Slå sammen med…" in the set's menu: every page of this set moves into the
 * picked set and this set is deleted (lib/note-set-merge.ts). The picked set
 * keeps its id and link and is analyzed again with every page. The action
 * redirects there (see `movePagesToStaging` for why).
 */
export async function mergeNoteSetIntoAndLeave(noteSetId: string, targetId: string): Promise<never> {
  if (noteSetId === targetId) throw new Error("Velg et annet notesett")
  const orgId = await requireEditableNoteSet(noteSetId)
  await assertNotSyncLocked(orgId, [targetId])
  const seen = await observe(noteSetId)
  await mergeNoteSetInto(orgId, noteSetId, targetId)
  await recordManualAction({
    action: "set.merge",
    orgId,
    noteSetId,
    seen,
    after: { targetId, via: "set-menu" },
  })
  revalidatePath("/notesett")
  revalidatePath("/filer")
  revalidatePath(`/notesett/${targetId}`)
  redirect(`/notesett/${targetId}`)
}
