/**
 * The music pass: a page a batch left unsorted is compared, by the music
 * printed on it, with the note sets the batch's pages went to (docs/spec,
 * *Batch ingestion* → *Matching by music*). Only for an org with the `music`
 * flag, and only when this deployment has an OMR service (`OMR_SECRET`).
 *
 * Two steps, minutes apart, because reading takes time:
 *
 * 1. `queueMusicPass`, right after the batch is grouped: pick the candidate
 *    sets by staff width, queue the pages to read (`omr_jobs`) and start the
 *    OMR machine.
 * 2. `finishMusicPass`, when the last of the batch's pages is read
 *    (`/api/omr/result`): score, store what the music said
 *    (`music_matches`), and place the clear matches.
 *
 * Nothing is kept between the two: step 2 works the plan out again from the
 * rows as they are then, so a page someone moved in the meantime is simply
 * no longer in it. The rules are pure, in `@notegruva/core/music`.
 *
 * Bar facts are a copy of the notes: this file logs ids, counts and scores,
 * never what was read.
 */
import { db } from "@/db/index"
import { files, ingestBatchDocuments, ingestBatches, musicMatches, noteSets, stageRuns } from "@/db/schema"
import { readBarFacts } from "@/lib/bar-facts-store"
import { parseOutcome, placeStagingPages } from "@/lib/ingest-grouping"
import { logger } from "@/lib/log"
import { isApprovalCurrent } from "@/lib/note-set-approval"
import { omrConfigured } from "@/lib/omr-auth"
import {
  anyWaiting,
  countWaiting,
  expireOmrJobs,
  markScored,
  queueOmrJobs,
  readPages,
  unscoredBatches,
} from "@/lib/omr-jobs"
import { startOmrMachine, type OmrStart } from "@/lib/omr-machine"
import { orgHasFeature } from "@/lib/org-features"
import { pipelineLog } from "@/lib/pipeline-log"
import { readPageEvidence } from "@/lib/staged-page-evidence"
import { detectModeFromUrl, getStorage } from "@/lib/storage"
import { isSyncLocked } from "@/lib/sync-lock"
import {
  judgeMusic,
  measureStaffWidth,
  musicFeatures,
  musicPile,
  namedPages,
  pagesToRead,
  planMusicPass,
  scoreMusicPlan,
  type MusicCandidateSet,
  type MusicPage,
  type MusicPlanEntry,
} from "@notegruva/core/music"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"

const log = logger("ingest")

/** The channel of pages a person moved out of a set (lib/note-set-split.ts). */
const MOVED = "moved"

export interface MusicPassPlan {
  batchId: string
  orgId: string
  /** The batch's holder of unsorted pages. */
  stagingId: string
  /** Pages the batch left unsorted (ignored pages and duplicates left out). */
  unsorted: number
  /** Note sets that received pages of the batch. */
  sets: number
  plan: MusicPlanEntry[]
  /** For each candidate set: whether a page may be put in it unasked. */
  takes: Map<string, { approved: boolean; locked: boolean }>
}

/** Why a batch has no music pass, in words for the operator. */
export type MusicPassSkip = "no such batch" | "not grouped yet" | "pages a person moved" | "no unsorted pages"

/**
 * The plan for a batch, from its rows as they are now. `staffWidths` stands
 * in for widths not stored yet (`measureMissingStaffWidths`).
 */
export async function loadMusicPass(
  batchId: string,
  staffWidths: ReadonlyMap<string, number | null> = new Map(),
): Promise<MusicPassPlan | { skip: MusicPassSkip }> {
  const batch = await db.query.ingestBatches.findFirst({
    where: eq(ingestBatches.id, batchId),
    columns: { id: true, orgId: true, channel: true, status: true, unsortedPages: true, stagingNoteSetId: true, outcome: true },
  })
  if (!batch) return { skip: "no such batch" }
  if (batch.status !== "grouped") return { skip: "not grouped yet" }
  // What a person put in the staging area stays where they put it.
  if (batch.channel === MOVED) return { skip: "pages a person moved" }
  if (batch.unsortedPages === 0) return { skip: "no unsorted pages" }

  const setIds = [...new Set(parseOutcome(batch.outcome).map((o) => o.noteSetId))]
  const rows = await db
    .select({ id: files.id, noteSetId: files.noteSetId })
    .from(files)
    .innerJoin(ingestBatchDocuments, eq(ingestBatchDocuments.id, files.batchDocumentId))
    .where(and(eq(ingestBatchDocuments.batchId, batchId), isNull(files.ignoredAt), isNull(files.duplicateOfId)))
  const unsorted = rows.filter((r) => r.noteSetId === batch.stagingNoteSetId)
  const placed = rows.filter((r) => setIds.includes(r.noteSetId))
  const base = { batchId, orgId: batch.orgId, stagingId: batch.stagingNoteSetId, unsorted: unsorted.length }
  if (unsorted.length === 0) return { skip: "no unsorted pages" }
  if (placed.length === 0) return { ...base, sets: 0, plan: [], takes: new Map() }

  const [evidence, sets] = await Promise.all([
    readPageEvidence([...unsorted, ...placed].map((r) => r.id)),
    db
      .select({
        id: noteSets.id,
        title: noteSets.title,
        ingestTitle: noteSets.ingestTitle,
        approvedAt: noteSets.approvedAt,
        pagesAddedAt: noteSets.pagesAddedAt,
        externalIngestStatus: noteSets.externalIngestStatus,
      })
      .from(noteSets)
      .where(and(eq(noteSets.orgId, batch.orgId), inArray(noteSets.id, setIds))),
  ])
  const musicPage = (id: string): MusicPage => {
    const read = evidence.get(id)
    return { id, staffWidth: read?.staffWidth ?? staffWidths.get(id) ?? null, printedPage: read?.printedPage ?? null }
  }
  const candidates: MusicCandidateSet[] = sets.map((set) => {
    const own = placed.flatMap((r) => {
      const read = r.noteSetId === set.id ? evidence.get(r.id) : undefined
      return read ? [{ id: r.id, title: read.title, fingerprints: read.fingerprints, runningTitles: read.runningTitles }] : []
    })
    return { id: set.id, namedPages: namedPages(own, [set.title, set.ingestTitle]).map(musicPage) }
  })
  const takes = new Map<string, { approved: boolean; locked: boolean }>()
  for (const set of sets) {
    takes.set(set.id, { approved: await isApprovalCurrent(set), locked: isSyncLocked(set.externalIngestStatus) })
  }
  return {
    ...base,
    sets: sets.length,
    plan: planMusicPass(
      unsorted.map((r) => musicPage(r.id)),
      candidates,
    ),
    takes,
  }
}

export type MusicPassQueued =
  | { status: "off" }
  | { status: "skipped"; reason: MusicPassSkip | "no candidates" }
  | { status: "queued"; pages: number; toRead: number; machine: OmrStart }
  | { status: "scored"; result: MusicPassResult }

/** Whether the pass runs at all for this org, in this deployment. */
export async function musicPassEnabled(orgId: string): Promise<boolean> {
  return omrConfigured() && (await orgHasFeature(orgId, "music"))
}

async function queueUnreadPages(batchId: string, wanted: string[]): Promise<string[]> {
  const read = await readPages(wanted)
  return queueOmrJobs(batchId, wanted.filter((id) => !read.has(id)))
}

/**
 * Step 1: queue the reading for a grouped batch. Safe to call again: a page
 * that is queued or read keeps its row. When every page is read already, it
 * goes straight to the verdicts.
 */
export async function queueMusicPass(batchId: string, orgId: string): Promise<MusicPassQueued> {
  if (!(await musicPassEnabled(orgId))) return { status: "off" }
  const pass = await loadMusicPass(batchId)
  if ("skip" in pass) return { status: "skipped", reason: pass.skip }
  if (pass.orgId !== orgId) return { status: "skipped", reason: "no such batch" }
  if (pass.plan.length === 0) return { status: "skipped", reason: "no candidates" }
  const added = await queueUnreadPages(batchId, pagesToRead(pass.plan))
  const waiting = await countWaiting(batchId)
  if (waiting === 0) return { status: "scored", result: await finishMusicPass(batchId) }
  const machine = await startOmrMachine()
  pipelineLog("music", pass.stagingId, "music pass queued", {
    batchId,
    unsorted: pass.unsorted,
    pages: pass.plan.length,
    queued: added.length,
    waiting,
    machine,
  })
  return { status: "queued", pages: pass.plan.length, toRead: waiting, machine }
}

export interface MusicPassResult {
  /** Unsorted pages the plan held when the verdicts were made. */
  pages: number
  /** Pages with bar facts, the unsorted ones and the reference pages. */
  read: number
  /** Pages whose music matched a set (a row in `music_matches`). */
  matched: number
  placed: number
  suggested: number
}

/**
 * Step 2: the verdicts, once the batch's pages are read. Safe to call twice
 * at once: a page's match is written once (`file_id` is the key), and only
 * the call that wrote it places the page.
 */
export async function finishMusicPass(batchId: string): Promise<MusicPassResult> {
  const result: MusicPassResult = { pages: 0, read: 0, matched: 0, placed: 0, suggested: 0 }
  const pass = await loadMusicPass(batchId)
  // The flag may have been removed since the pages were queued.
  if ("skip" in pass || pass.plan.length === 0 || !(await musicPassEnabled(pass.orgId))) {
    await markScored(batchId)
    return result
  }
  const wanted = pagesToRead(pass.plan)
  // Deduplication can replace a planned reference while the reader is busy.
  // Give its replacement a chance to be read before comparing the candidates.
  await queueUnreadPages(batchId, wanted)
  if ((await countWaiting(batchId)) > 0) {
    await startOmrMachine()
    return result
  }
  const facts = await readBarFacts(wanted)
  const features = new Map([...facts].map(([id, page]) => [id, musicFeatures(page)]))
  const pile = musicPile([...features.values()])
  result.pages = pass.plan.length
  result.read = features.size

  const toPlace = new Map<string, string[]>()
  for (const entry of pass.plan) {
    const verdict = judgeMusic(scoreMusicPlan(entry, features, pile))
    if (verdict === null) continue
    const [written] = await db
      .insert(musicMatches)
      .values({
        fileId: entry.pageId,
        noteSetId: verdict.setId,
        orgId: pass.orgId,
        score: verdict.score,
        nextNoteSetId: verdict.nextSetId,
        nextScore: verdict.nextScore,
      })
      .onConflictDoNothing()
      .returning({ fileId: musicMatches.fileId })
    if (written === undefined) continue
    result.matched++
    const set = pass.takes.get(verdict.setId)
    // What a person approved or is publishing does not change by itself:
    // there a clear match is a suggestion too.
    if (verdict.clear && set !== undefined && !set.approved && !set.locked) {
      toPlace.set(verdict.setId, [...(toPlace.get(verdict.setId) ?? []), entry.pageId])
    } else {
      result.suggested++
    }
  }
  for (const [noteSetId, pageIds] of toPlace) {
    try {
      await placeStagingPages(pass.orgId, pageIds, { kind: "existing", noteSetId })
      await db.update(musicMatches).set({ placedAt: new Date() }).where(inArray(musicMatches.fileId, pageIds))
      result.placed += pageIds.length
    } catch (err) {
      // The pages stay unsorted, and their matches show as suggestions.
      result.suggested += pageIds.length
      log.warn("music pass could not place pages", {
        batchId,
        noteSetId,
        pages: pageIds.length,
        error: err instanceof Error ? err.message : "Unknown error",
      })
    }
  }
  await markScored(batchId)
  pipelineLog("music", pass.stagingId, "music pass done", { batchId, ...result })
  return result
}

/**
 * Step 1, started and not waited for: grouping calls this and goes on. Does
 * nothing in a deployment with no OMR service. Never throws.
 */
export function startMusicPass(batchId: string, orgId: string): void {
  if (!omrConfigured()) return
  void queueMusicPass(batchId, orgId).catch((err: unknown) => {
    log.warn("music pass could not be queued", { batchId, error: err instanceof Error ? err.message : "Unknown error" })
  })
}

/** Finish the batch when none of its pages wait to be read any more. */
export async function finishMusicPassIfRead(batchId: string): Promise<void> {
  if ((await countWaiting(batchId)) > 0) return
  await finishMusicPass(batchId)
}

/** How long a fully read batch may wait for its verdicts before the sweep makes them. */
const UNSCORED_GRACE_MS = 2 * 60_000

/**
 * The safety net, run by the periodic sweep: give up pages that have waited
 * for hours (the machine cannot be started), bring the machine up when
 * pages wait (it stopped between a queue and a claim, or died mid-page),
 * and make the verdicts for a batch whose last answer did not get to.
 */
export async function sweepMusicPass(): Promise<{ waiting: boolean }> {
  if (!omrConfigured()) return { waiting: false }
  for (const batchId of await expireOmrJobs()) {
    await finishMusicPassIfRead(batchId).catch((err: unknown) => {
      log.warn("music pass failed after pages were given up", { batchId, error: err instanceof Error ? err.message : "Unknown error" })
    })
  }
  const waiting = await anyWaiting()
  if (waiting) await startOmrMachine()
  for (const batchId of await unscoredBatches(UNSCORED_GRACE_MS)) {
    await finishMusicPass(batchId).catch((err: unknown) => {
      log.warn("music pass sweep failed", { batchId, error: err instanceof Error ? err.message : "Unknown error" })
    })
  }
  return { waiting: waiting || await anyWaiting() }
}

/**
 * The staff width of each page of the batch that has none stored: pages
 * processed before extract measured it. Measured from the cleaned page, as
 * extract does. Reads only; `storeStaffWidths` keeps them.
 */
export async function measureMissingStaffWidths(batchId: string): Promise<Map<string, number | null>> {
  const rows = await db
    .select({ id: files.id, cleaned: files.cleanedBlobUrl })
    .from(files)
    .innerJoin(ingestBatchDocuments, eq(ingestBatchDocuments.id, files.batchDocumentId))
    .innerJoin(stageRuns, and(eq(stageRuns.fileId, files.id), eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done")))
    .where(and(eq(ingestBatchDocuments.batchId, batchId), sql`not (${stageRuns.result} ? 'staffWidth')`))
  const widths = new Map<string, number | null>()
  for (const row of rows) {
    if (!row.cleaned) continue
    try {
      const image = await getStorage(detectModeFromUrl(row.cleaned)).read(row.id, "cleaned")
      widths.set(row.id, await measureStaffWidth(image))
    } catch {
      // A page that cannot be read gets no width, and no music match.
    }
  }
  return widths
}

/** Keep measured staff widths in each page's extract result, where extract puts them. */
export async function storeStaffWidths(widths: ReadonlyMap<string, number | null>): Promise<void> {
  for (const [fileId, width] of widths) {
    await db
      .update(stageRuns)
      .set({ result: sql`jsonb_set(${stageRuns.result}, '{staffWidth}', ${JSON.stringify(width)}::jsonb)` })
      .where(and(eq(stageRuns.fileId, fileId), eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done")))
  }
}
