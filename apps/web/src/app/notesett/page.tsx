import { cleanOcrCreditNames } from "@notegruva/core/credit-names"
export const dynamic = "force-dynamic"

import { latestApprovalSql, unreviewedPagesSql } from "@/lib/note-set-review-sql"
import { db } from "@/db/index"
import { noteSets, files, ingestBatches, externalSessions } from "@/db/schema"
import { brokenTitle, filenameTitle } from "@/lib/set-title"
import { and, inArray, desc, eq, gt, isNull, ne, or, sql, count } from "drizzle-orm"
import { Badge, Button, Flex, Text } from "@radix-ui/themes"
import Link from "next/link"
import { NoteSetRow } from "../_components/note-set-row"
import type { StagingState } from "../_components/note-set-card-view"
import { CreateNoteSetButton } from "../_components/create-note-set-button"
import { UploadFilesLink } from "../_components/upload-files-link"
import { HomeDropzone } from "../_components/home-dropzone"
import { SelectionBar, SetSelectionProvider } from "../_components/set-selection"
import { getOrgIdOrNull } from "@/lib/auth"
import { DEMO_LIMIT_MESSAGE, SUPPORT_EMAIL, getDemoState } from "@/lib/org-plan"
import { DemoNotice } from "../_components/demo-notice"
import { ScanGuide } from "../_components/scan-guide"
import { closeQuietBatches } from "@/lib/ingest-batch"
import { newMarker } from "@/lib/new-marker"
import {
  noteSetStatus,
  noteSetStatusDetail,
  noteSetStatusWarning,
  overviewVoiceCounts,
  contentChangedAt,
  parseVoiceSummary,
  toDate,
  type NoteSetStatus,
  type NoteSetStatusInput,
} from "@/lib/note-set-status"
import { listPickableSets } from "@/lib/pickable-sets"
import { ReviewItem } from "./_components/review-item"
import { AutoRefresh } from "./_components/auto-refresh"
import {
  NoSearchMatches,
  NoteSetSearchField,
  NoteSetSearchProvider,
  SearchableSection,
  StatusFilterChips,
} from "./_components/note-set-search"
import type { FilterEntry } from "./_components/status-filter"
import { noteSetSearchText } from "@/lib/note-set-search"
import type { NoteSetRankInput } from "@/lib/note-set-ranking"
import { NoteSetSortChips, NoteSetSortProvider } from "./_components/note-set-sort"
import { BulkSync } from "./_components/bulk-sync"
import { readOrgBulkRun } from "@/lib/external/bulk-sync"
import { kickSyncQueue } from "@/lib/external/sync-queue"
import { countRescanPages } from "@/lib/rescan"
import { activeSyncLine } from "../_components/sync-queue-model"
import { readSyncCheck } from "../_components/sync-check-model"
import type { SyncProgressState } from "../_components/sync-steps"
import { previewLinkById } from "@/lib/page-image-links"

export default async function NoteSettPage() {
  const orgId = await getOrgIdOrNull()
  if (!orgId) return null
  // Backstop for the SFTP gateway's quiet timer and the sweep (lib/ingest-batch.ts).
  await closeQuietBatches(orgId)
  const allRows = await db
    .select({
      id: noteSets.id,
      title: noteSets.title,
      titleManual: noteSets.titleManual,
      typedFields: noteSets.typedFields,
      composer: noteSets.composer,
      lyricist: noteSets.lyricist,
      arranger: noteSets.arranger,
      recordingArtist: noteSets.recordingArtist,
      createdAt: noteSets.createdAt,
      updatedAt: noteSets.updatedAt,
      storageMode: noteSets.storageMode,
      externalIngestStatus: noteSets.externalIngestStatus,
      externalIngestedAt: noteSets.externalIngestedAt,
      externalIngestProgress: noteSets.externalIngestProgress,
      externalSyncCheck: noteSets.externalSyncCheck,
      pipelineStatus: noteSets.pipelineStatus,
      reviewReason: noteSets.reviewReason,
      reviewCandidates: noteSets.reviewCandidates,
      pagesAddedAt: noteSets.pagesAddedAt,
      ingestBatchId: noteSets.ingestBatchId,
      lastOpenedAt: noteSets.lastOpenedAt,
      uploadingUntil: noteSets.uploadingUntil,
      voiceSummary: noteSets.voiceSummary,
      fileCount: count(files.id),
      unreviewedPages: unreviewedPagesSql,
      latestApprovalAt: latestApprovalSql,
      processedCount: sql<number>`count(${files.id}) filter (where ${files.status} in ('done', 'failed'))::int`,
      latestPageAt: sql<Date | string | null>`max(${files.createdAt})`,
      coverFileId: sql<string | null>`(
        select ${files.id} from ${files}
        where ${files.noteSetId} = ${noteSets.id}
          and ${files.ignoredAt} is null
          and ${files.status} = 'done'
          and ${files.previewBlobUrl} is not null
        order by (${files.id} = ${noteSets.coverFileId}) desc nulls last,
          ${files.sortOrder} asc, ${files.createdAt} asc
        limit 1
      )`,
    })
    .from(noteSets)
    .leftJoin(files, and(eq(files.noteSetId, noteSets.id), isNull(files.ignoredAt)))
    .where(eq(noteSets.orgId, orgId))
    .groupBy(noteSets.id)
    .orderBy(desc(noteSets.updatedAt))

  // Batches still arriving or being sorted: their staging sets show progress
  // and a "Sorter nå" button instead of a title. A sorted batch's staging
  // set that still holds unsorted pages is not a note set: it lives under
  // Filer only (lib/staging-sets.ts).
  const inFlight = await db
    .select({
      id: ingestBatches.id,
      stagingNoteSetId: ingestBatches.stagingNoteSetId,
      status: ingestBatches.status,
    })
    .from(ingestBatches)
    .where(
      and(
        eq(ingestBatches.orgId, orgId),
        or(ne(ingestBatches.status, "grouped"), gt(ingestBatches.unsortedPages, 0)),
      ),
    )
  const holders = new Set(inFlight.filter((b) => b.status === "grouped").map((b) => b.stagingNoteSetId))
  const rows = allRows.filter((r) => !holders.has(r.id))
  for (const row of rows) {
    if (row.arranger && !row.typedFields?.includes("arranger")) row.arranger = cleanOcrCreditNames(row.arranger)
    if (row.composer && !row.typedFields?.includes("composer")) row.composer = cleanOcrCreditNames(row.composer)
  }
  // Load names only for suspect legacy titles. Reading the list never changes a set.
  const suspect = rows.filter(r => !r.titleManual && r.title?.trim() && brokenTitle(r.title))
  if (suspect.length) {
    const names = await db.select({ set: files.noteSetId, originalName: files.originalName })
      .from(files)
      .innerJoin(noteSets, eq(files.noteSetId, noteSets.id))
      .where(and(eq(noteSets.orgId, orgId), inArray(files.noteSetId, suspect.map(s => s.id)),
        isNull(files.ignoredAt), isNull(files.duplicateOfId), eq(files.status, "done")))
    const bySet = new Map<string, typeof names>()
    for (const name of names) {
      const group = bySet.get(name.set)
      if (group) group.push(name)
      else bySet.set(name.set, [name])
    }
    for (const row of suspect) row.title = filenameTitle(bySet.get(row.id) ?? [])
  }
  // Signed links to each set's cover preview (lib/page-image-links.ts): the
  // browser loads them straight from the private bucket.
  const coverVersionOf = (r: { updatedAt: Date | string | null }) =>
    r.updatedAt ? new Date(r.updatedAt).getTime() : null
  const coverSrcs = new Map(
    await Promise.all(
      rows.map(async (r) => [
        r.id,
        await previewLinkById(r.coverFileId, coverVersionOf(r), r.storageMode),
      ] as const),
    ),
  )
  const stagingOf = new Map(inFlight.map((b) => [b.stagingNoteSetId, b]))
  const stagingState = (set: (typeof rows)[number]): StagingState | undefined => {
    const batch = stagingOf.get(set.id)
    if (!batch || batch.status === "grouped") return undefined
    return {
      batchId: batch.id,
      status: batch.status,
      processed: set.processedCount,
      total: set.fileCount,
    }
  }

  // Where each set stands in the workflow (lib/note-set-status.ts). The
  // staging set of an open batch, or a set the browser is still uploading
  // into, is still collecting pages.
  const now = Date.now()
  const sets = rows.map((s) => {
    const input: NoteSetStatusInput = {
      pipelineStatus: s.pipelineStatus,
      fileCount: s.fileCount,
      collecting:
        stagingOf.get(s.id)?.status === "open" ||
        (s.uploadingUntil != null && s.uploadingUntil.getTime() > now),
      voiceSummary: parseVoiceSummary(s.voiceSummary),
      unreviewedPages: s.unreviewedPages,
      latestApprovalAt: toDate(s.latestApprovalAt),
      pagesAddedAt: s.pagesAddedAt,
      latestPageAt: toDate(s.latestPageAt),
      externalIngestStatus: s.externalIngestStatus,
      externalIngestedAt: s.externalIngestedAt,
    }
    const status = noteSetStatus(input)
    return {
      ...s,
      input,
      status,
      statusDetail: noteSetStatusDetail(input, status),
      statusWarning: noteSetStatusWarning(input, status),
    }
  })

  // The sets shown as being processed, with their step, so the list keeps in
  // step with the activity pill (auto-refresh.tsx). Staging rows show no status.
  const processingSteps = Object.fromEntries(
    sets.filter((s) => s.status === "processing" && !stagingState(s)).map((s) => [s.id, s.pipelineStatus]),
  )

  // "Trenger tilsyn": sets batch sorting was unsure about wait above the list
  // for the director's decision (docs/use-cases.md, UC-7).
  const review = sets.filter((s) => s.reviewReason)
  const settled = sets.filter((s) => !s.reviewReason)
  const processing = sets.some(
    (s) =>
      s.status === "collecting" ||
      s.status === "processing" ||
      s.status === "syncing" ||
      // The server is reading the portal: the set is queued or let go within minutes.
      readSyncCheck(s.externalSyncCheck, now)?.state === "checking",
  )
  // What the filter chips count and pick by (status-filter.ts). They are the
  // page's overview, so there is no status strip and no section per stage.
  const filterEntries: Record<string, FilterEntry> = Object.fromEntries(
    sets.map((s) => [s.id, { review: !!s.reviewReason, status: s.status }]),
  )
  const [pickable, rescan, session, demo, bulkRun] = await Promise.all([
    listPickableSets(orgId),
    countRescanPages(orgId),
    db.query.externalSessions.findFirst({
      where: and(eq(externalSessions.orgId, orgId), eq(externalSessions.portal, "styreportalen")),
      columns: { capturedAt: true },
    }),
    getDemoState(orgId),
    // A bulk upload whose check or question waits on the server
    // (lib/external/bulk-sync.ts): shown again after the page was left.
    readOrgBulkRun(orgId),
  ])
  const locked = demo.demo && demo.exhausted
  // Sets the server is uploading now (lib/external/sync-queue.ts), so the
  // bulk upload's progress shows again after a reload or in another tab.
  const syncingSets = sets.flatMap((s) =>
    s.externalIngestStatus === "queued" || s.externalIngestStatus === "running"
      ? [{ id: s.id, title: s.title?.trim() || "Uten tittel", queued: s.externalIngestStatus === "queued" }]
      : [],
  )
  // A sync whose machine died is taken up again.
  if (syncingSets.length > 0) kickSyncQueue()
  const candidateIds = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []

  // What the home page's search box matches, per set (lib/note-set-search.ts).
  const searchTexts = Object.fromEntries(sets.map((s) => [s.id, noteSetSearchText(s)]))

  // What the row order needs per set (lib/note-set-ranking.ts). `group` keeps
  // the sets in work first, then the ones uploading, then the published ones,
  // in every order the chips pick, so the list reads top down like the
  // workflow and shift-click ranges follow it.
  const groupOf = (s: (typeof sets)[number]) => (s.status === "syncing" ? 1 : s.status === "synced" ? 2 : 0)
  const ranks: Record<string, NoteSetRankInput> = Object.fromEntries(
    settled.map((s) => [
      s.id,
      {
        status: s.status,
        ...overviewVoiceCounts(s.input.voiceSummary),
        fileCount: s.fileCount,
        changedAt: (contentChangedAt(s.pagesAddedAt, s.input.latestPageAt) ?? s.createdAt).getTime(),
        group: groupOf(s),
      },
    ]),
  )

  const rowItems = (items: typeof sets) =>
    items.map((s) => ({
      id: s.id,
      node: (
        <NoteSetRow
          {...overviewVoiceCounts(s.input.voiceSummary)}
          id={s.id}
          title={s.title}
          composer={s.composer}
          lyricist={s.lyricist}
          arranger={s.arranger}
          recordingArtist={s.recordingArtist}
          fileCount={s.fileCount}
          coverFileId={s.coverFileId}
          coverVersion={s.updatedAt ? new Date(s.updatedAt).getTime() : null}
          coverSrc={coverSrcs.get(s.id)}
          status={s.status}
          statusDetail={s.statusDetail}
          statusWarning={s.statusWarning}
          pagesAddedAfterSync={
            !!s.pagesAddedAt && !!s.externalIngestedAt && s.pagesAddedAt > s.externalIngestedAt
          }
          newMarker={newMarker(s)}
          staging={stagingState(s)}
          sync={
            s.externalIngestStatus === "queued" || s.externalIngestStatus === "running"
              ? activeSyncLine(
                  s.externalIngestStatus,
                  s.externalIngestStatus === "running"
                    ? (s.externalIngestProgress as SyncProgressState | null)
                    : null,
                )
              : undefined
          }
        />
      ),
    }))

  return (
    <HomeDropzone lockedMessage={locked ? DEMO_LIMIT_MESSAGE : null}>
      <NoteSetSearchProvider texts={searchTexts} entries={filterEntries}>
        <NoteSetSortProvider ranks={ranks}>
          <SetSelectionProvider
            sets={settled
              .filter((s) => s.status !== "syncing")
              .map((s) => ({ id: s.id, status: s.status, title: s.title }))}
            sessionCaptured={!!session?.capturedAt}
          >
            <AutoRefresh active={processing} steps={processingSteps} />
            <Flex direction="column" gap="6">
              <Flex justify="between" align="end" gap="4" wrap="wrap">
                <h1 className="editorial-title" style={{ fontSize: "clamp(44px, 6vw, 72px)", margin: 0 }}>
                  Notesett
                </h1>
                <Flex gap="3" align="center" wrap="wrap">
                  {/* Pages marked for the scanner wait on this list; shown only while some do. */}
                  {rescan > 0 && (
                    <Button asChild size="3" variant="soft" color="orange">
                      <Link href="/ny-skann" aria-label={`Trenger ny skann: ${rescan} ${rescan === 1 ? "side" : "sider"}`}>
                        Ny skann
                        <Badge size="1" color="orange" variant="solid" radius="full">
                          {rescan}
                        </Badge>
                      </Link>
                    </Button>
                  )}
                  <UploadFilesLink />
                  <CreateNoteSetButton disabled={locked} />
                </Flex>
              </Flex>

              {demo.demo && (
                <DemoNotice used={demo.used} limit={demo.limit} supportEmail={SUPPORT_EMAIL} />
              )}

              <BulkSync syncing={syncingSets} run={bulkRun} />

              {sets.length === 0 ? (
                <Flex direction="column" gap="6">
                  <hr className="editorial-rule" />
                  <Flex direction="column" align="center" gap="2" py="6">
                    <Text size="3" color="gray" style={{ fontStyle: "italic" }}>
                      Ingen notesett ennå.
                    </Text>
                    <Text size="2" color="gray" align="center" style={{ maxWidth: "52ch" }}>
                      Last opp eller slipp skannede noteark hvor som helst på siden.
                      Notegruva finner ut hvilket notesett sidene hører til, og
                      organiserer stemmene etter instrument, klare for synkronisering
                      til arkivet.
                    </Text>
                    <Flex mt="2">
                      <UploadFilesLink size="2" variant="soft" />
                    </Flex>
                  </Flex>
                  <hr className="editorial-rule" />
                  {/* New here: how to scan, before the first upload. */}
                  <ScanGuide title="Slik skanner du noter" />
                </Flex>
              ) : (
                <Flex direction="column" gap="6">
                  <Flex direction="column" gap="3">
                    <NoteSetSearchField />
                    <Flex justify="between" align="center" gap="3" wrap="wrap">
                      <StatusFilterChips />
                      <NoteSetSortChips />
                    </Flex>
                  </Flex>
                  <NoSearchMatches ids={sets.map((s) => s.id)} />
                  <SearchableSection
                    layout="list"
                    heading={{
                      title: "Trenger tilsyn",
                      description: "Notegruva var usikker på hvor disse sidene hører hjemme",
                    }}
                    items={review.map((s) => ({
                      id: s.id,
                      node: (
                        <ReviewItem
                          id={s.id}
                          title={s.title}
                          reason={s.reviewReason ?? ""}
                          fileCount={s.fileCount}
                          previewFileId={s.coverFileId}
                          previewVersion={s.updatedAt ? new Date(s.updatedAt).getTime() : null}
                          previewSrc={coverSrcs.get(s.id)}
                          processing={s.status === "processing" || s.status === "collecting"}
                          candidateIds={candidateIds(s.reviewCandidates)}
                          sets={pickable}
                        />
                      ),
                    }))}
                  />
                  {/* One list: each row's badge says where the set stands,
                      and the chips above count and pick the stages. */}
                  <SearchableSection layout="rows" items={rowItems(settled)} />
                </Flex>
              )}
            </Flex>
            <SelectionBar />
          </SetSelectionProvider>
        </NoteSetSortProvider>
      </NoteSetSearchProvider>
    </HomeDropzone>
  )
}
