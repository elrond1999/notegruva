/**
 * The music reference of each note set: two whole voices that stray pages
 * are compared with by music (docs/spec, *Batch ingestion* → *Matching by
 * music*). Only for an org with the `music` flag.
 *
 * `note_sets.music_reference_step` says what a set waits for, and the minute
 * sweep (`sweepMusicReferences`) does it:
 *
 * - `pick`, from the end of the set's analysis: have two voices read, a third
 *   when they do not match, and store the pages that match.
 * - `compare`, when that gave the set reference pages it did not have: compare
 *   the pages waiting in the staging area with it.
 *
 * The sweep does it, and not the answer for the last page: a set's pages are
 * often queued by its batch's own music pass, so no one answer says that a
 * voice is read. The step is in the database, so a deploy loses nothing.
 *
 * Bar facts are a copy of the notes: this file logs ids, counts and scores,
 * never what was read.
 */
import { db } from "@/db/index"
import {
  files,
  ingestBatches,
  manualActions,
  musicMatches,
  noteSets,
  stagingSuggestionDismissals,
  type MusicReferenceStep,
} from "@/db/schema"
import type { AssignedInstrument } from "@/app/_components/types"
import { logger } from "@/lib/log"
import {
  loadMusicPages,
  loadOtherSets,
  musicPassEnabled,
  namedPagesOf,
  readFeatures,
  storeUnsortedVerdicts,
  yieldToRequests,
} from "@/lib/music-pass"
import { omrConfigured } from "@/lib/omr-auth"
import { jobStatuses, queueOmrJobs, waitingInQueue } from "@/lib/omr-jobs"
import { pipelineLog } from "@/lib/pipeline-log"
import { readPageEvidence } from "@/lib/staged-page-evidence"
import { stagingSetsNotYetNoteSets } from "@/lib/staging-sets"
import {
  MUSIC_SUGGEST_OTHER,
  judgeMusic,
  musicPile,
  nextReferenceStep,
  planMusicPass,
  pagesToScore,
  referenceVoices,
  scoreMusicPlan,
  type MusicFeatures,
  type MusicPlanEntry,
  type MusicVerdict,
} from "@notegruva/core/music"
import { getInstrumentGroup } from "@notegruva/parser"
import { and, asc, eq, gt, inArray, isNotNull, isNull, ne, notInArray, sql } from "drizzle-orm"

const log = logger("ingest")

/** Not the id of any batch, like `READ_ALL_BATCH`: no verdict hangs on these jobs. */
export const REFERENCE_BATCH = "reference:no-batch"

/** Reference pages are queued only while fewer pages than this wait in the
 *  whole queue: about 25 minutes of reading. The service takes the oldest
 *  page first and a page is given up after two hours, so a new upload must
 *  not stand behind hundreds of them. */
export const REFERENCE_MAX_WAITING = 100

/** Sets picked in one sweep: scoring is CPU work on the web machine. */
const PICKS_PER_SWEEP = 10

/** A set's analysis is done: its reference is picked again. Never throws. */
export async function requestMusicReference(noteSetId: string, orgId: string): Promise<void> {
  if (!omrConfigured()) return
  try {
    if (!(await musicPassEnabled(orgId))) return
    // A set still waiting to be compared loses its reference here, so the new
    // pick counts as new and the waiting pages are compared after all.
    await db
      .update(noteSets)
      .set({
        musicReferenceStep: "pick",
        musicReference: sql`case when ${noteSets.musicReferenceStep} = 'compare' then null else ${noteSets.musicReference} end`,
      })
      .where(eq(noteSets.id, noteSetId))
  } catch (err) {
    log.warn("music reference not asked for", { noteSetId, error: err instanceof Error ? err.message : "Unknown error" })
  }
}

async function setStep(noteSetIds: string[], step: MusicReferenceStep | null): Promise<void> {
  if (noteSetIds.length === 0) return
  await db.update(noteSets).set({ musicReferenceStep: step }).where(inArray(noteSets.id, noteSetIds))
}

/** The voices of a set to try, best first, as the ids of their pages. */
export async function loadReferenceVoices(noteSetId: string): Promise<string[][]> {
  const [set] = await db
    .select({ title: noteSets.title, ingestTitle: noteSets.ingestTitle })
    .from(noteSets)
    .where(eq(noteSets.id, noteSetId))
  if (set === undefined) return []
  const pages = await db
    .select({ id: files.id, category: files.pageCategory, instrument: files.assignedInstrument })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        eq(files.status, "done"),
        isNotNull(files.cleanedBlobUrl),
        isNull(files.ignoredAt),
        isNull(files.duplicateOfId),
      ),
    )
    .orderBy(asc(files.sortOrder), asc(files.id))
  const ids = pages.map((p) => p.id)
  const named = new Set(namedPagesOf(set, ids, await readPageEvidence(ids)))
  return referenceVoices(
    pages.flatMap((p) => {
      const voice = p.instrument as AssignedInstrument | null
      if (p.category !== "instrument" || !voice) return []
      // A part shared with percussion ("clarinet+bells") reads badly too.
      const families = voice.name.split("+").map((name) => getInstrumentGroup(name))
      return [
        {
          id: p.id,
          voice: JSON.stringify([voice.name, voice.key, voice.voice, voice.clef ?? null, voice.part ?? null]),
          instrument: voice.name,
          number: voice.voice ?? 1,
          family: families.includes("slagverk") || voice.clef === "percussion" ? "slagverk" : (voice.group ?? families[0]),
          named: named.has(p.id),
        },
      ]
    }),
  )
}

/** Queue pages that were never queued, as far as there is room. */
async function queueReads(fileIds: string[]): Promise<void> {
  const room = REFERENCE_MAX_WAITING - (await waitingInQueue())
  if (room > 0) await queueOmrJobs(REFERENCE_BATCH, fileIds.slice(0, room))
}

export type PickResult =
  /** Pages of its voices still have to be read. */
  | { status: "reading"; pageIds: string[] }
  /** The reference pages; none when no two voices match. */
  | { status: "picked"; pageIds: string[] }

/** Work out a set's reference from what is read now. Writes nothing. */
export async function pickReference(noteSetId: string): Promise<PickResult> {
  const voices = await loadReferenceVoices(noteSetId)
  const statuses = await jobStatuses(voices.flat())
  const isWaiting = (id: string) => statuses.get(id) === "pending" || statuses.get(id) === "claimed"
  // Known without reading any bar facts, and true for most of the wait.
  const waiting = voices.flat().filter(isWaiting)
  if (waiting.length > 0) return { status: "reading", pageIds: waiting }
  const answered = new Set(statuses.keys())
  const features = new Map<string, MusicFeatures>()
  if (voices.length >= 2 && voices.slice(0, 2).flat().every((id) => answered.has(id))) {
    await readFeatures([...answered], features)
  }
  const step = nextReferenceStep(voices, answered, features, musicPile([...features.values()]))
  return step.kind === "read" ? { status: "reading", pageIds: step.pageIds } : { status: "picked", pageIds: step.pageIds }
}

/** Returns whether the set's reference is settled: false while pages are read. */
async function pickStep(set: { id: string; before: string[] | null }): Promise<boolean> {
  const result = await pickReference(set.id)
  if (result.status === "reading") {
    await queueReads(result.pageIds)
    return false
  }
  const before = new Set(set.before ?? [])
  const isNew = result.pageIds.some((id) => !before.has(id))
  await db
    .update(noteSets)
    .set({ musicReference: result.pageIds, musicReferenceStep: isNew ? "compare" : null })
    .where(and(eq(noteSets.id, set.id), eq(noteSets.musicReferenceStep, "pick")))
  pipelineLog("music", set.id, "music reference picked", { pages: result.pageIds.length, compare: isNew })
  return true
}

/**
 * The unsorted pages the music may still judge: not matched before, not in a
 * holder a person made, and not handled by a person since. Refusing a
 * suggestion does not count as handling: the page still waits, and only the
 * refused set is out (`refusedSets`).
 */
async function waitingPages(orgId: string): Promise<string[]> {
  const rows = await db
    .select({ id: files.id })
    .from(files)
    .innerJoin(ingestBatches, eq(ingestBatches.stagingNoteSetId, files.noteSetId))
    .leftJoin(musicMatches, eq(musicMatches.fileId, files.id))
    .where(
      and(
        eq(ingestBatches.orgId, orgId),
        eq(ingestBatches.status, "grouped"),
        gt(ingestBatches.unsortedPages, 0),
        ne(ingestBatches.channel, "moved"),
        eq(files.status, "done"),
        isNotNull(files.cleanedBlobUrl),
        isNull(files.ignoredAt),
        isNull(files.duplicateOfId),
        isNull(musicMatches.fileId),
        sql`not exists (select 1 from ${manualActions} where ${manualActions.orgId} = ${orgId}
          and ${manualActions.action} <> 'pages.suggestion.dismiss' and ${manualActions.fileIds} ? ${files.id})`,
      ),
    )
    .orderBy(files.id)
  return [...new Set(rows.map((r) => r.id))]
}

/** "<page> <set>" for each set a person said a page does not belong in. */
async function refusedSets(orgId: string): Promise<Set<string>> {
  const rows = await db
    .select({ fileId: stagingSuggestionDismissals.fileId, noteSetId: stagingSuggestionDismissals.noteSetId })
    .from(stagingSuggestionDismissals)
    .where(eq(stagingSuggestionDismissals.orgId, orgId))
  return new Set(rows.map((r) => `${r.fileId} ${r.noteSetId}`))
}

/**
 * Compare the waiting pages with the sets that just became sure. All of the
 * org's sets at once: the waiting pages are loaded one time, and a page that
 * two of them match is judged with both known. A page is first scored against
 * the new ones, and only a page that could be a suggestion for one of them is
 * judged against every set.
 */
async function compareStep(orgId: string, setIds: string[]): Promise<void> {
  const pageIds = await waitingPages(orgId)
  const statuses = await jobStatuses(pageIds)
  const unqueued = pageIds.filter((id) => !statuses.has(id))
  if (unqueued.length > 0) {
    await queueReads(unqueued)
    return
  }
  if ([...statuses.values()].some((s) => s === "pending" || s === "claimed")) return

  const readIds = pageIds.filter((id) => statuses.get(id) === "done")
  const stored = { matched: 0, placed: 0, suggested: 0 }
  if (readIds.length > 0) {
    const [pages, sets, refused] = [await loadMusicPages(readIds), await loadOtherSets(orgId, []), await refusedSets(orgId)]
    const planFor = (ids: ReadonlySet<string>, candidates: typeof sets.candidates): MusicPlanEntry[] =>
      planMusicPass(pages.filter((p) => ids.has(p.id)), candidates).map((entry) => ({
        ...entry,
        candidates: entry.candidates.filter((c) => !refused.has(`${entry.pageId} ${c.setId}`)),
      }))
    const features = new Map<string, MusicFeatures>()
    const sure = planFor(new Set(readIds), sets.candidates.filter((c) => setIds.includes(c.id)))
    await readFeatures(pagesToScore(sure), features)
    const pile = musicPile([...features.values()])
    const near = new Set<string>()
    for (const entry of sure) {
      await yieldToRequests()
      if (scoreMusicPlan(entry, features, pile).some((s) => s.score >= MUSIC_SUGGEST_OTHER)) near.add(entry.pageId)
    }
    const all = planFor(near, sets.candidates)
    await readFeatures(pagesToScore(all), features)
    const kinds = new Map(sets.candidates.map((c) => [c.id, "other" as const]))
    const verdicts: Array<{ pageId: string; verdict: MusicVerdict }> = []
    for (const entry of all) {
      await yieldToRequests()
      const verdict = judgeMusic(scoreMusicPlan(entry, features, pile), { kinds })
      if (verdict !== null) verdicts.push({ pageId: entry.pageId, verdict })
    }
    Object.assign(stored, await storeUnsortedVerdicts(orgId, verdicts, sets.takes))
  }
  // Only the sets still at this step: one whose analysis ended meanwhile is
  // to be picked again.
  await db
    .update(noteSets)
    .set({ musicReferenceStep: null })
    .where(and(inArray(noteSets.id, setIds), eq(noteSets.musicReferenceStep, "compare")))
  log.info("waiting pages compared with new music references", { orgId, sets: setIds.length, pages: readIds.length, ...stored })
}

let sweeping = false

/**
 * Do what can be done now for every set with a step, in every org. Run by the
 * minute sweep, before the OMR machine is started for what this queues.
 */
export async function sweepMusicReferences(): Promise<{ waiting: boolean }> {
  if (!omrConfigured()) return { waiting: false }
  if (sweeping) return { waiting: true }
  sweeping = true
  try {
    const due = await db
      .select({
        id: noteSets.id,
        orgId: noteSets.orgId,
        step: noteSets.musicReferenceStep,
        before: noteSets.musicReference,
      })
      .from(noteSets)
      .where(isNotNull(noteSets.musicReferenceStep))
      .orderBy(noteSets.id)
    const budget = { picks: PICKS_PER_SWEEP }
    for (const orgId of new Set(due.map((s) => s.orgId))) {
      const sets = due.filter((s) => s.orgId === orgId)
      if (!(await musicPassEnabled(orgId))) {
        await setStep(sets.map((s) => s.id), null)
        continue
      }
      await sweepOrg(orgId, sets, budget)
    }
    const [left] = await db.select({ id: noteSets.id }).from(noteSets).where(isNotNull(noteSets.musicReferenceStep)).limit(1)
    return { waiting: left !== undefined }
  } finally {
    sweeping = false
  }
}

interface DueSet {
  id: string
  step: MusicReferenceStep | null
  before: string[] | null
}

/** One org's steps. Takes what it picks from the sweep's budget. */
async function sweepOrg(orgId: string, sets: DueSet[], budget: { picks: number }): Promise<void> {
  const stepIs = (step: MusicReferenceStep) => and(eq(noteSets.orgId, orgId), eq(noteSets.musicReferenceStep, step))
  // A set that is analyzed again asks again when that is done.
  const dropped = await db
    .update(noteSets)
    .set({ musicReferenceStep: null })
    .where(and(stepIs("pick"), ne(noteSets.pipelineStatus, "done")))
    .returning({ id: noteSets.id })
  const busy = new Set(dropped.map((s) => s.id))
  for (const set of sets) {
    if (set.step !== "pick" || busy.has(set.id) || budget.picks <= 0) continue
    try {
      await yieldToRequests()
      if (await pickStep(set)) budget.picks--
    } catch (err) {
      // Left out until the set's next analysis, so one bad set does not keep
      // the sweep at a minute for ever.
      await setStep([set.id], null)
      log.warn("music reference could not be picked", { noteSetId: set.id, error: err instanceof Error ? err.message : "Unknown error" })
    }
  }
  // The waiting pages are compared once, when no set is left to pick.
  const [toPick] = await db.select({ id: noteSets.id }).from(noteSets).where(stepIs("pick")).limit(1)
  if (toPick !== undefined) return
  const sure = (await db.select({ id: noteSets.id }).from(noteSets).where(stepIs("compare"))).map((s) => s.id)
  if (sure.length === 0) return
  try {
    await compareStep(orgId, sure)
  } catch (err) {
    await setStep(sure, null)
    log.warn("waiting pages could not be compared", { orgId, sets: sure.length, error: err instanceof Error ? err.message : "Unknown error" })
  }
}

export interface ReferenceOverview {
  /** Analyzed sets with no reference picked and none asked for. */
  missing: string[]
  /** Sets with a step left, sets with a reference, and sets where no two voices matched. */
  working: number
  sure: number
  unsure: number
}

/** Where the org's note sets are, for `pnpm ops music-reference`. */
export async function referenceOverview(orgId: string): Promise<ReferenceOverview> {
  const rows = await db
    .select({ id: noteSets.id, step: noteSets.musicReferenceStep, reference: noteSets.musicReference })
    .from(noteSets)
    .where(
      and(eq(noteSets.orgId, orgId), eq(noteSets.pipelineStatus, "done"), notInArray(noteSets.id, stagingSetsNotYetNoteSets(orgId))),
    )
    .orderBy(noteSets.id)
  const idle = rows.filter((r) => r.step === null)
  return {
    missing: idle.flatMap((r) => (r.reference === null ? [r.id] : [])),
    working: rows.length - idle.length,
    sure: idle.filter((r) => (r.reference?.length ?? 0) > 0).length,
    unsure: idle.filter((r) => r.reference?.length === 0).length,
  }
}

/** Ask for a reference for these sets: the sweep picks them. */
export async function requestMusicReferences(noteSetIds: string[]): Promise<void> {
  await setStep(noteSetIds, "pick")
}
