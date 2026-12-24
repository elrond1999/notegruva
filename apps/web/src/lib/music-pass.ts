/**
 * The music pass: a page a batch left unsorted, or put in a set by scan
 * order alone, is compared by the music printed on it with the note sets of
 * the org (docs/spec, *Batch ingestion* → *Matching by music*). Only for an org with the `music`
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
import { files, ingestBatchDocuments, ingestBatches, manualActions, musicMatches, noteSets, stageRuns } from "@/db/schema"
import { readBarFacts } from "@/lib/bar-facts-store"
import { parseOutcome, placeStagingPages } from "@/lib/ingest-grouping"
import { logger } from "@/lib/log"
import { reviewedSetIds } from "@/lib/note-set-review-sql"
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
import { readPageEvidence, type ParsedPage } from "@/lib/staged-page-evidence"
import { detectModeFromUrl, getStorage } from "@/lib/storage"
import { stagingSetsNotYetNoteSets } from "@/lib/staging-sets"
import { isSyncLocked } from "@/lib/sync-lock"
import {
  MUSIC_PLACE,
  judgeMusic,
  measureStaffWidth,
  musicFeatures,
  musicPile,
  namedPages,
  otherSetReads,
  pagesToRead,
  pagesToScore,
  planMusicPass,
  scoreMusicPlan,
  sharedMusic,
  type MusicCandidateSet,
  type MusicFeatures,
  type MusicPage,
  type MusicPassPage,
  type MusicPlanEntry,
  type MusicVerdict,
} from "@notegruva/core/music"
import { and, eq, gte, inArray, isNull, notInArray, sql } from "drizzle-orm"

const log = logger("ingest")

/** The channel of pages a person moved out of a set (lib/note-set-split.ts). */
const MOVED = "moved"

export interface MusicPassPlan {
  batchId: string
  orgId: string
  /** The batch's holder of unsorted pages. */
  stagingId: string
  /** When the batch was grouped: a move that has to wait is given up two hours after. */
  groupedAt: Date | null
  /** Pages the batch left unsorted (ignored pages and duplicates left out). */
  unsorted: number
  /** Pages of the batch in a set by scan order alone: none of the set's named pages. */
  inSets: number
  /** Note sets that received pages of the batch. */
  sets: number
  /** Every other set of the org with a named or reference page. */
  otherSets: number
  plan: MusicPlanEntry[]
  /** The candidate sets, for reading other sets' pages once (`otherSetReads`). */
  candidates: MusicCandidateSet[]
  /** For each candidate set: whether a page may be put in it, or taken out of it, unasked. */
  takes: SetTakes
}

type SetTakes = Map<string, { reviewed: boolean; locked: boolean }>
type Evidence = ReadonlyMap<string, ParsedPage>

/** Why a batch has no music pass, in words for the operator. */
export type MusicPassSkip = "no such batch" | "not grouped yet" | "pages a person moved" | "no pages to judge"

interface SetRow {
  id: string
  title: string | null
  ingestTitle: string | null
  pagesAddedAt: Date | null
  externalIngestStatus: string | null
  arranger: string[] | null
  musicReference: string[] | null
}

const setColumns = {
  id: noteSets.id,
  title: noteSets.title,
  ingestTitle: noteSets.ingestTitle,
  pagesAddedAt: noteSets.pagesAddedAt,
  externalIngestStatus: noteSets.externalIngestStatus,
  arranger: noteSets.arranger,
  musicReference: noteSets.musicReference,
}

/** Pages a person placed, moved or picked since then: music leaves them where they are. */
export async function placedByPerson(orgId: string, fileIds: string[], since: Date): Promise<Set<string>> {
  if (fileIds.length === 0) return new Set()
  const rows = await db
    .select({ fileIds: manualActions.fileIds })
    .from(manualActions)
    .where(
      and(
        eq(manualActions.orgId, orgId),
        gte(manualActions.createdAt, since),
        sql`${manualActions.fileIds} ?| array[${sql.join(
          fileIds.map((id) => sql`${id}`),
          sql`, `,
        )}]::text[]`,
      ),
    )
  const wanted = new Set(fileIds)
  return new Set(rows.flatMap((r) => (Array.isArray(r.fileIds) ? r.fileIds.filter((id): id is string => typeof id === "string" && wanted.has(id)) : [])))
}

function musicPageOf(id: string, evidence: Evidence, staffWidths: ReadonlyMap<string, number | null> = new Map()): MusicPage {
  const read = evidence.get(id)
  return {
    id,
    staffWidth: read?.staffWidth ?? staffWidths.get(id) ?? null,
    printedPage: read?.printedPage ?? null,
    arrangers: read?.arrangers ?? [],
  }
}

/** The pages among `ids` as the pass compares them. */
export async function loadMusicPages(ids: string[]): Promise<MusicPage[]> {
  const evidence = await readPageEvidence(ids)
  return ids.map((id) => musicPageOf(id, evidence))
}

/** Of a set's shown pages, those that say by themselves that they belong to it. */
export function namedPagesOf(set: { title: string | null; ingestTitle: string | null }, ids: string[], evidence: Evidence): string[] {
  const own = ids.flatMap((id) => {
    const read = evidence.get(id)
    return read ? [{ id, title: read.title, fingerprints: read.fingerprints, runningTitles: read.runningTitles }] : []
  })
  return namedPages(own, [set.title, set.ingestTitle])
}

async function takesOf(sets: SetRow[]): Promise<SetTakes> {
  const reviewed = await reviewedSetIds(sets.map((s) => s.id))
  return new Map(sets.map((s) => [s.id, { reviewed: reviewed.has(s.id), locked: isSyncLocked(s.externalIngestStatus) }]))
}

/**
 * Every note set of the org as an "other" set, but those in `except`: its
 * named pages, and its music reference (lib/music-reference.ts). A reference
 * page that left the set, or is ignored or an older version, no longer counts.
 */
export async function loadOtherSets(
  orgId: string,
  except: string[],
  staffWidths?: ReadonlyMap<string, number | null>,
): Promise<{ candidates: MusicCandidateSet[]; takes: SetTakes }> {
  const sets = await db
    .select(setColumns)
    .from(noteSets)
    .where(
      and(
        eq(noteSets.orgId, orgId),
        notInArray(noteSets.id, stagingSetsNotYetNoteSets(orgId)),
        except.length > 0 ? notInArray(noteSets.id, except) : undefined,
      ),
    )
  if (sets.length === 0) return { candidates: [], takes: new Map() }
  const rows = await db
    .select({ id: files.id, noteSetId: files.noteSetId })
    .from(files)
    .where(and(inArray(files.noteSetId, sets.map((s) => s.id)), isNull(files.ignoredAt), isNull(files.duplicateOfId)))
  const bySet = new Map<string, string[]>()
  for (const r of rows) {
    const ids = bySet.get(r.noteSetId)
    if (ids) ids.push(r.id)
    else bySet.set(r.noteSetId, [r.id])
  }
  const evidence = await readPageEvidence(rows.map((r) => r.id))
  const page = (id: string) => musicPageOf(id, evidence, staffWidths)
  const candidates = sets.flatMap((set): MusicCandidateSet[] => {
    const ids = bySet.get(set.id) ?? []
    const named = namedPagesOf(set, ids, evidence)
    const picked = new Set(set.musicReference ?? [])
    const reference = ids.filter((id) => picked.has(id))
    if (named.length === 0 && reference.length === 0) return []
    return [
      {
        id: set.id,
        kind: "other",
        arrangers: set.arranger ?? [],
        namedPages: named.map(page),
        ...(reference.length > 0 ? { referencePages: reference.map(page) } : {}),
      },
    ]
  })
  return { candidates, takes: await takesOf(sets) }
}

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
    columns: { id: true, orgId: true, channel: true, status: true, stagingNoteSetId: true, outcome: true, createdAt: true, groupedAt: true },
  })
  if (!batch) return { skip: "no such batch" }
  if (batch.status !== "grouped") return { skip: "not grouped yet" }
  // What a person put in the staging area stays where they put it.
  if (batch.channel === MOVED) return { skip: "pages a person moved" }

  const setIds = [...new Set(parseOutcome(batch.outcome).map((o) => o.noteSetId))]
  const rows = await db
    .select({ id: files.id, noteSetId: files.noteSetId })
    .from(files)
    .innerJoin(ingestBatchDocuments, eq(ingestBatchDocuments.id, files.batchDocumentId))
    .where(and(eq(ingestBatchDocuments.batchId, batchId), isNull(files.ignoredAt), isNull(files.duplicateOfId)))
  const unsorted = rows.filter((r) => r.noteSetId === batch.stagingNoteSetId)
  const placed = rows.filter((r) => setIds.includes(r.noteSetId) && r.noteSetId !== batch.stagingNoteSetId)
  const base = { batchId, orgId: batch.orgId, stagingId: batch.stagingNoteSetId, groupedAt: batch.groupedAt, unsorted: unsorted.length }
  if (unsorted.length === 0 && placed.length === 0) return { skip: "no pages to judge" }

  const batchSets = await db
    .select(setColumns)
    .from(noteSets)
    .where(and(eq(noteSets.orgId, batch.orgId), inArray(noteSets.id, setIds.length > 0 ? setIds : [""])))
  const batchSetIds = new Set(batchSets.map((s) => s.id))
  const others = await loadOtherSets(batch.orgId, [batch.stagingNoteSetId, ...batchSets.map((s) => s.id)], staffWidths)

  const evidence = await readPageEvidence([...unsorted, ...placed].map((r) => r.id))
  const musicPage = (id: string) => musicPageOf(id, evidence, staffWidths)
  const candidates: MusicCandidateSet[] = []
  const namedInBatch = new Set<string>()
  for (const set of batchSets) {
    const ids = namedPagesOf(set, placed.filter((r) => r.noteSetId === set.id).map((r) => r.id), evidence)
    for (const id of ids) namedInBatch.add(id)
    candidates.push({ id: set.id, kind: "batch", arrangers: set.arranger ?? [], namedPages: ids.map(musicPage) })
  }
  candidates.push(...others.candidates)

  const scanOrder = placed.filter((r) => !namedInBatch.has(r.id))
  const byPerson = await placedByPerson(batch.orgId, [...unsorted, ...scanOrder].map((r) => r.id), batch.createdAt)
  const pages: MusicPassPage[] = [
    ...unsorted.filter((r) => !byPerson.has(r.id)).map((r) => musicPage(r.id)),
    ...scanOrder.filter((r) => !byPerson.has(r.id)).map((r) => ({ ...musicPage(r.id), inSetId: r.noteSetId })),
  ]
  const takes = new Map([...others.takes, ...(await takesOf(batchSets))])
  return {
    ...base,
    inSets: scanOrder.length,
    sets: batchSets.length,
    otherSets: others.candidates.length,
    plan: planMusicPass(pages, candidates),
    candidates,
    takes,
  }
}

/**
 * The pages a plan has to have read: the pages to judge and the reference
 * pages of their batch sets, and pages of other sets no pass has read enough
 * of yet. Some are read already.
 */
export async function musicPassReads(pass: MusicPassPlan): Promise<string[]> {
  const wanted = pagesToRead(pass.plan)
  const others = pass.candidates.filter((c) => c.kind === "other").flatMap((c) => c.namedPages.map((p) => p.id))
  const read = await readPages([...wanted, ...others])
  return [...new Set([...wanted, ...otherSetReads(pass.candidates, read)])]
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
  const wanted = await musicPassReads(pass)
  const read = await readPages(wanted)
  const added = await queueOmrJobs(
    batchId,
    wanted.filter((id) => !read.has(id)),
  )
  const waiting = await countWaiting(batchId)
  if (waiting === 0) return { status: "scored", result: await finishMusicPass(batchId) }
  const machine = await startOmrMachine()
  pipelineLog("music", pass.stagingId, "music pass queued", {
    batchId,
    unsorted: pass.unsorted,
    inSets: pass.inSets,
    pages: pass.plan.length,
    queued: added.length,
    waiting,
    machine,
  })
  return { status: "queued", pages: pass.plan.length, toRead: waiting, machine }
}

export interface MusicPassResult {
  /** Pages the plan held when the verdicts were made: unsorted, and in a set by scan order. */
  pages: number
  /** Pages with bar facts, the judged ones and the reference pages. */
  read: number
  /** Pages whose music matched a set (a row in `music_matches`). */
  matched: number
  placed: number
  /** Pages in a set by scan order that music moved to another set (counted in `placed` too). */
  movedOut: number
  suggested: number
  /** Pages to move out of a set still being analyzed: the sweep tries again. */
  waiting: number
}

/** How long a move out of a set may wait for the set's analysis. */
const MOVE_WAIT_MS = 2 * 60 * 60_000
const BAR_FACTS_CHUNK = 100

export async function readFeatures(ids: string[], into: Map<string, MusicFeatures>): Promise<void> {
  const missing = ids.filter((id) => !into.has(id))
  for (let i = 0; i < missing.length; i += BAR_FACTS_CHUNK) {
    for (const [id, facts] of await readBarFacts(missing.slice(i, i + BAR_FACTS_CHUNK))) into.set(id, musicFeatures(facts))
  }
}

/** Let the web machine answer requests between pages: scoring is CPU work. */
export const yieldToRequests = () => new Promise<void>((resolve) => setImmediate(resolve))

/**
 * Store what the music said of unsorted pages, and place the clear matches.
 * A page's match is written once, and only the call that wrote it places the
 * page. What a person approved or is publishing does not change by itself:
 * there a clear match is a suggestion too.
 */
export async function storeUnsortedVerdicts(
  orgId: string,
  verdicts: Array<{ pageId: string; verdict: MusicVerdict }>,
  takes: SetTakes,
  logFields: Record<string, string> = {},
): Promise<{ matched: number; placed: number; suggested: number }> {
  const result = { matched: 0, placed: 0, suggested: 0 }
  const toPlace = new Map<string, string[]>()
  for (const { pageId, verdict } of verdicts) {
    const target = takes.get(verdict.setId)
    const [written] = await db
      .insert(musicMatches)
      .values({
        fileId: pageId,
        noteSetId: verdict.setId,
        orgId,
        score: verdict.score,
        nextNoteSetId: verdict.nextSetId,
        nextScore: verdict.nextScore,
      })
      .onConflictDoNothing()
      .returning({ fileId: musicMatches.fileId })
    if (written === undefined) continue
    result.matched++
    if (verdict.clear && target !== undefined && !target.reviewed && !target.locked) {
      toPlace.set(verdict.setId, [...(toPlace.get(verdict.setId) ?? []), pageId])
    } else {
      result.suggested++
    }
  }
  for (const [noteSetId, pageIds] of toPlace) {
    try {
      await placeStagingPages(orgId, pageIds, { kind: "existing", noteSetId })
      await db.update(musicMatches).set({ placedAt: new Date() }).where(inArray(musicMatches.fileId, pageIds))
      result.placed += pageIds.length
    } catch (err) {
      // The pages stay unsorted, and their matches show as suggestions.
      result.suggested += pageIds.length
      log.warn("music could not place pages", {
        ...logFields,
        noteSetId,
        pages: pageIds.length,
        error: err instanceof Error ? err.message : "Unknown error",
      })
    }
  }
  return result
}

/**
 * Step 2: the verdicts, once the batch's pages are read. Safe to call twice
 * at once: a page's match is written once (`file_id` is the key), and only
 * the call that wrote it places the page.
 *
 * A page is first scored against the batch's sets. Only a page they do not
 * settle is scored against the other sets too: an unsorted page with no
 * clear match, and a page in a set by scan order whose own set scores under
 * `MUSIC_PLACE` (one that matches its own set that well stays).
 */
export async function finishMusicPass(batchId: string): Promise<MusicPassResult> {
  const result: MusicPassResult = { pages: 0, read: 0, matched: 0, placed: 0, movedOut: 0, suggested: 0, waiting: 0 }
  const pass = await loadMusicPass(batchId)
  // The flag may have been removed since the pages were queued.
  if ("skip" in pass || pass.plan.length === 0 || !(await musicPassEnabled(pass.orgId))) {
    await markScored(batchId)
    return result
  }
  // Dedupe may have replaced a reference since the original plan was queued.
  const wanted = await musicPassReads(pass)
  const read = await readPages(wanted)
  await queueOmrJobs(batchId, wanted.filter((id) => !read.has(id)))
  if (await countWaiting(batchId)) {
    await startOmrMachine()
    return result
  }
  const features = new Map<string, MusicFeatures>()
  await readFeatures(pagesToRead(pass.plan), features)
  const pile = musicPile([...features.values()])
  const shared = sharedMusic(pass.plan, features, pile)
  const kinds = new Map(pass.candidates.map((c) => [c.id, c.kind ?? "batch"]))
  result.pages = pass.plan.length

  const verdicts: Array<{ entry: MusicPlanEntry; verdict: MusicVerdict }> = []
  const later: MusicPlanEntry[] = []
  for (const entry of pass.plan) {
    const batchOnly = { ...entry, candidates: entry.candidates.filter((c) => c.kind !== "other") }
    const scores = scoreMusicPlan(batchOnly, features, pile)
    const verdict = judgeMusic(scores, { inSetId: entry.inSetId, kinds, shared })
    const ownScore = scores.find((s) => s.setId === entry.inSetId)?.score ?? 0
    const settled = entry.inSetId !== undefined ? ownScore >= MUSIC_PLACE.score : verdict?.clear === true
    const hasOthers = entry.candidates.some((c) => c.kind === "other")
    if (settled || !hasOthers || !features.has(entry.pageId)) {
      if (verdict !== null) verdicts.push({ entry, verdict })
    } else later.push(entry)
  }
  if (later.length > 0) {
    await readFeatures(pagesToScore(later), features)
    for (const entry of later) {
      await yieldToRequests()
      const verdict = judgeMusic(scoreMusicPlan(entry, features, pile), { inSetId: entry.inSetId, kinds, shared })
      if (verdict !== null) verdicts.push({ entry, verdict })
    }
  }
  result.read = features.size

  const unsorted: Array<{ pageId: string; verdict: MusicVerdict }> = []
  const toMove = new Map<string, Map<string, string[]>>()
  const busy = new Set<string>()
  for (const { entry, verdict } of verdicts) {
    const target = pass.takes.get(verdict.setId)
    const takes = target !== undefined && !target.reviewed && !target.locked
    if (entry.inSetId !== undefined) {
      // A page in a set by scan order: moved, or left alone. It gets no suggestion.
      const source = pass.takes.get(entry.inSetId)
      if (!verdict.clear || !takes || source === undefined || source.reviewed || source.locked) continue
      const bySource = toMove.get(verdict.setId) ?? new Map<string, string[]>()
      bySource.set(entry.inSetId, [...(bySource.get(entry.inSetId) ?? []), entry.pageId])
      toMove.set(verdict.setId, bySource)
      continue
    }
    unsorted.push({ pageId: entry.pageId, verdict })
  }
  const stored = await storeUnsortedVerdicts(pass.orgId, unsorted, pass.takes, { batchId })
  result.matched += stored.matched
  result.placed += stored.placed
  result.suggested += stored.suggested
  if (toMove.size > 0) {
    const sources = [...new Set([...toMove.values()].flatMap((m) => [...m.keys()]))]
    const status = await db
      .select({ id: noteSets.id, pipelineStatus: noteSets.pipelineStatus })
      .from(noteSets)
      .where(inArray(noteSets.id, sources))
    for (const s of status) if (s.pipelineStatus !== "done" && s.pipelineStatus !== "failed") busy.add(s.id)
  }
  for (const [noteSetId, bySource] of toMove) {
    const picks = [...bySource]
      .filter(([sourceId, ids]) => {
        if (!busy.has(sourceId)) return true
        result.waiting += ids.length
        return false
      })
      .map(([sourceId, fileIds]) => ({ sourceId, fileIds }))
    if (picks.length === 0) continue
    const verdictOf = new Map(verdicts.map((v) => [v.entry.pageId, v.verdict]))
    try {
      // The match is written before the move and only by the call that wrote it,
      // so two calls at once move a page once.
      const pageIds = picks.flatMap((p) => p.fileIds)
      const written = await db
        .insert(musicMatches)
        .values(
          pageIds.map((fileId) => {
            const v = verdictOf.get(fileId) as MusicVerdict
            return { fileId, noteSetId, orgId: pass.orgId, score: v.score, nextNoteSetId: v.nextSetId, nextScore: v.nextScore }
          }),
        )
        .onConflictDoNothing()
        .returning({ fileId: musicMatches.fileId })
      const mine = new Set(written.map((w) => w.fileId))
      const ownPicks = picks.map((p) => ({ ...p, fileIds: p.fileIds.filter((id) => mine.has(id)) })).filter((p) => p.fileIds.length > 0)
      if (ownPicks.length === 0) continue
      // Lazy: note-set-split reaches note-set-ready, which imports this module.
      const { movePagesFromSets } = await import("@/lib/note-set-split")
      const moved = await movePagesFromSets(pass.orgId, ownPicks, noteSetId)
      const movedIds = moved.flatMap((m) => m.movedIds).filter((id) => mine.has(id))
      await db.update(musicMatches).set({ placedAt: new Date() }).where(inArray(musicMatches.fileId, movedIds))
      result.matched += mine.size
      result.placed += movedIds.length
      result.movedOut += movedIds.length
    } catch (err) {
      // The pages stay where grouping put them. Their match rows say what the
      // music found, with no placed_at; a page in a set is never a suggestion.
      log.warn("music pass could not move pages", {
        batchId,
        noteSetId,
        pages: picks.reduce((n, p) => n + p.fileIds.length, 0),
        error: err instanceof Error ? err.message : "Unknown error",
      })
    }
  }
  // A move out of a set still being analyzed waits for the sweep, up to two
  // hours after grouping. A batch whose pages were all read before it was
  // grouped has no jobs for the sweep to find, and does not wait.
  const waitMore = result.waiting > 0 && pass.groupedAt !== null && Date.now() - pass.groupedAt.getTime() < MOVE_WAIT_MS
  if (!waitMore) await markScored(batchId)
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
  return { waiting }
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
