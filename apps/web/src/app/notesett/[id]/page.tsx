import { sharedSourceTitle } from "@/lib/split-suggestion"
import { db } from "@/db/index"
import { displayCredits, setTitleForDisplay } from "@/lib/set-title"
import { pageImageLinks } from "@/lib/page-image-links"
import { noteSets, files, stageRuns, externalSessions } from "@/db/schema"
import { and, eq, asc, inArray } from "drizzle-orm"
import { extractForBrowser } from "@/lib/stored-extract"
import { notFound } from "next/navigation"
import { Suspense } from "react"
import { NoteSetDetail } from "./_components/note-set-detail"
import { UnsortedSuggestionSlot } from "./_components/unsorted-suggestion-slot"
import { GatheredSlot } from "./_components/gathered-slot"
import type { IngestError, IngestWarning } from "./_components/use-external-ingest"
import type { ExtractMetadata } from "@/app/_components/types"
import type { SyncProgressState } from "@/app/_components/sync-steps"
import { kickSyncQueue } from "@/lib/external/sync-queue"
import { getOrgId } from "@/lib/auth"
import { orgHasFeature } from "@/lib/org-features"
import { listPickableSets } from "@/lib/pickable-sets"
import { loadUsualVoices } from "@/lib/usual-voices-load"
import { hasLiveOriginal } from "@/lib/original-scan"
import { loadEditions } from "@/lib/edition-links"
import { parseSplitSuggestion } from "@/lib/split-suggestion"
import { dropMergedVoices, readMergedVoices, readVoiceNames } from "@/lib/voice-names"
import { countNewPagesAfterSync } from "@/lib/new-pages-after-sync"
import { readSyncCheck } from "@/app/_components/sync-check-model"

function candidateIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []
}

export default async function NoteSetPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const orgId = await getOrgId()

  const noteSet = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, id), eq(noteSets.orgId, orgId)),
  })

  if (!noteSet) notFound()

  const fileRows = await db
    .select({
      id: files.id,
      originalName: files.originalName,
      status: files.status,
      fileSize: files.fileSize,
      cleanedBlobUrl: files.cleanedBlobUrl,
      previewBlobUrl: files.previewBlobUrl,
      displayBlobUrl: files.displayBlobUrl,
      rawBlobUrl: files.rawBlobUrl,
      cleanAnalysis: files.cleanAnalysis,
      duplicateOfId: files.duplicateOfId,
      ignoredAt: files.ignoredAt,
      rescanRequestedAt: files.rescanRequestedAt,
      pageApprovedAt: files.pageApprovedAt,
      imageEditedAt: files.imageEditedAt,
      originalExpiresAt: files.originalExpiresAt,
      scanCut: files.scanCut,
      sortOrder: files.sortOrder,
      pageCategory: files.pageCategory,
      pageCategorySource: files.pageCategorySource,
      assignedInstrument: files.assignedInstrument,
      assignedInstrumentSource: files.assignedInstrumentSource,
      updatedAt: files.updatedAt,
      createdAt: files.createdAt,
    })
    .from(files)
    .where(eq(files.noteSetId, id))
    .orderBy(asc(files.sortOrder), asc(files.createdAt))

  const processingIds = fileRows
    .filter((f) => f.status === "processing")
    .map((f) => f.id)
  const fileIds = fileRows.map((f) => f.id)

  // Read side by side, so the page waits for the slowest and not for the sum.
  const [activeRuns, extractRuns, imageLinks, pickableSets, usualVoices, canGather, session, editions] = await Promise.all([
    processingIds.length > 0
      ? db
          .select({ fileId: stageRuns.fileId, stage: stageRuns.stage })
          .from(stageRuns)
          .where(
            and(
              eq(stageRuns.status, "processing"),
              inArray(stageRuns.fileId, processingIds),
            ),
          )
      : [],
    fileIds.length > 0
      ? db
          .select({ fileId: stageRuns.fileId, result: extractForBrowser })
          .from(stageRuns)
          .where(
            and(
              eq(stageRuns.stage, "extract"),
              eq(stageRuns.status, "done"),
              inArray(stageRuns.fileId, fileIds),
            ),
          )
      : [],
    // Signed links to each page's images (lib/page-image-links.ts): the browser
    // loads them straight from the private bucket, not through the web machine.
    Promise.all(fileRows.map((f) => pageImageLinks(f, f.updatedAt?.getTime()))),
    // The org's sets, for "Hører til…" in review and for "Flytt til…" on some
    // pages (docs/use-cases.md, UC-6b).
    listPickableSets(orgId),
    // The voices the band usually has, for "Andre stemmer" in the voice list.
    loadUsualVoices(orgId),
    // A tap on a line of text gathers pages (docs/use-cases.md, UC-6c).
    orgHasFeature(orgId, "gather"),
    db.query.externalSessions.findFirst({
      where: and(eq(externalSessions.orgId, orgId), eq(externalSessions.portal, "styreportalen")),
    }),
    // Other editions of the song, split from this set (docs/use-cases.md, UC-6b).
    loadEditions(orgId, noteSet),
  ])

  const stageMap = new Map(
    activeRuns.flatMap((r) => (r.fileId != null ? [[r.fileId, r.stage] as const] : [])),
  )

  const extractMap = new Map<string, ExtractMetadata>(
    extractRuns.flatMap((r) =>
      r.fileId != null && r.result != null ? [[r.fileId, r.result as ExtractMetadata] as const] : [],
    ),
  )

  const split = noteSet.splitSuggestionDismissedAt ? null : parseSplitSuggestion(noteSet.splitSuggestion)
  const commonTitle = sharedSourceTitle(parseSplitSuggestion(noteSet.splitSuggestion), fileRows, extractMap)

  // Pages that arrived after a member last looked at the set get a "Ny" chip.
  // The client stamps the new "last opened" once mounted (markNoteSetOpened),
  // so this read sees the previous visit, which is the one that matters.
  const previousOpened = noteSet.lastOpenedAt
  const initialFiles = fileRows.map(({ createdAt, originalExpiresAt, imageEditedAt, previewBlobUrl, displayBlobUrl, rawBlobUrl, ...f }, i) => ({
    ...f,
    images: imageLinks[i],
    missingImage: f.status === "failed" && !rawBlobUrl && !f.cleanedBlobUrl,
    hasOriginal: hasLiveOriginal(originalExpiresAt),
    fileSize: f.fileSize,
    ignoredAt: f.ignoredAt?.toISOString() ?? null,
    rescanRequestedAt: f.rescanRequestedAt?.toISOString() ?? null,
    pageApprovedAt: f.pageApprovedAt?.toISOString() ?? null,
    updatedAt: f.updatedAt?.getTime() ?? null,
    activeStage: stageMap.get(f.id) ?? null,
    extract: extractMap.get(f.id) ?? null,
    assignedInstrument: f.assignedInstrument as { name: string; key: string; voice: number; clef?: string; part?: string; group?: string; pageIndex?: number } | null,
    isNew: previousOpened != null && createdAt > previousOpened,
    sinceResult: noteSet.analyzedAt != null && createdAt > noteSet.analyzedAt,
  }))

  // Synced, then given pages by batch sorting: the archive is behind. Count
  // the pages that came in after the last sync (not duplicates) so the page can say how many.
  const newPagesAfterSync = countNewPagesAfterSync(
    noteSet.externalIngestedAt,
    noteSet.pagesAddedAt,
    fileRows,
  )

  // When the set's content last changed, for the status and for whether the
  // sign-off still stands (lib/note-set-status.ts).
  const latestPageAt = fileRows.reduce<Date | null>(
    (max, f) => (f.ignoredAt == null && (max == null || f.createdAt > max) ? f.createdAt : max),
    null,
  )

  // "Trenger tilsyn": the decision is offered here too, since the
  // notification email links straight to this page (docs/use-cases.md, UC-7).
  const review = noteSet.reviewReason
    ? {
        reason: noteSet.reviewReason,
        candidateIds: candidateIds(noteSet.reviewCandidates),
      }
    : null

  // A sync whose machine died is taken up again (lib/external/sync-queue.ts).
  if (noteSet.externalIngestStatus === "queued" || noteSet.externalIngestStatus === "running") {
    kickSyncQueue()
  }

  return (
    <NoteSetDetail
      noteSet={{
        id: noteSet.id,
        studio: process.env.NOTESTUDIO_ENABLED === "true",
        title: noteSet.typedFields?.includes("title") ? noteSet.title :
          setTitleForDisplay(noteSet, fileRows.filter(f => f.status === "done"), commonTitle),
        ...displayCredits(noteSet),
        lyricist: noteSet.lyricist,
        recordingArtist: noteSet.recordingArtist,
        metadata: (noteSet.metadata as Record<string, string>) ?? null,
        coverFileId: noteSet.coverFileId,
        // A voice merged into another one ("Flytt sidene dit") is not a
        // voice of the set, even if the overview lists it.
        expectedInstruments: dropMergedVoices(
          noteSet.expectedInstruments as Array<{ name: string; key: string; voice: number; clef?: string; part?: string; raw?: string; label?: string; group?: string; source?: "overview" | "overview-variant" | "scan-only" | "manual" }> | null,
          readMergedVoices(noteSet.mergedVoices),
        ),
        voiceNames: readVoiceNames(noteSet.voiceNames),
        pipelineStatus: noteSet.pipelineStatus,
        analyzed: noteSet.analyzedAt != null,
        externalIngestStatus: noteSet.externalIngestStatus,
        // The check before an upload is stored, so a page opened while it
        // runs or waits for an answer shows it (lib/external/sync-check.ts).
        externalSyncCheck:
          noteSet.externalIngestStatus === "queued" || noteSet.externalIngestStatus === "running"
            ? null
            : readSyncCheck(noteSet.externalSyncCheck, Date.now()),
        externalUrl: noteSet.externalUrl,
        externalIngestedAt: noteSet.externalIngestedAt?.toISOString() ?? null,
        externalIngestError:
          (noteSet.externalIngestError as IngestError | null) ?? null,
        externalIngestWarnings: (noteSet.externalIngestWarnings as IngestWarning[] | null) ?? [],
        externalIngestProgress:
          noteSet.externalIngestStatus === "running"
            ? ((noteSet.externalIngestProgress as SyncProgressState | null) ?? null)
            : null,
        pagesAddedAt: noteSet.pagesAddedAt?.toISOString() ?? null,
        latestPageAt: latestPageAt?.toISOString() ?? null,
        pendingImageEdits: fileRows.filter((f) => f.imageEditedAt != null && f.ignoredAt == null).length,
      }}
      initialFiles={initialFiles}
      sessionCapturedAt={session?.capturedAt?.toISOString() ?? null}
      review={review}
      pickableSets={pickableSets}
      usualVoices={usualVoices}
      canGather={canGather}
      gathered={
        <Suspense fallback={null}>
          <GatheredSlot orgId={orgId} noteSetId={noteSet.id} />
        </Suspense>
      }
      newPagesAfterSync={newPagesAfterSync}
      // Offered until the director splits the set or dismisses the idea
      // (docs/use-cases.md, UC-6b).
      splitSuggestion={split}
      editions={editions}
      // Unsorted pages that may belong here (docs/use-cases.md, UC-7). Streamed
      // in on its own, so the set's page never waits for the staging area.
      unsortedSuggestion={
        <Suspense key={noteSet.id} fallback={null}>
          <UnsortedSuggestionSlot orgId={orgId} noteSetId={noteSet.id} />
        </Suspense>
      }
    />
  )
}
