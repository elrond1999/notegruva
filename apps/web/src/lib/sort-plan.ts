/**
 * Many page moves and merges in one go, for a library that was checked as a
 * whole (`pnpm ops apply-sort-plan`). The moves are the app's own
 * (`movePagesToStaging`, `placeStagingPages`, `mergeNoteSetInto`), so they do
 * what the buttons do; this file only decides which are left to do and in
 * which order.
 *
 * Stray pages go by way of the staging area: a set is busy after one move out
 * of it, so a set with pages for eight others would otherwise need eight
 * rounds. Re-runnable: a page that is no longer where the plan found it counts
 * as done, and so does a merge whose source is gone.
 *
 * Nothing is started for a set pages were taken out of: it is only reset, and
 * the recovery sweep starts it. A set that receives pages is kicked by the
 * app's own code, so a script must give `CLAIM_FANOUT_URL` a value first.
 *
 * Sets held by a sync are refused. There is no sign-off on a set to protect:
 * the page verdicts stay with the pages they were given to, and a page moved
 * in without one puts the set back in review.
 */
import { isDeepStrictEqual } from "node:util"
import { and, eq, gt, inArray } from "drizzle-orm"
import { db } from "@/db/index"
import { files, ingestBatches, noteSets } from "@/db/schema"
import { placeStagingPages } from "@/lib/ingest-grouping"
import { mergeNoteSetInto } from "@/lib/note-set-merge"
import { movePagesToStaging } from "@/lib/note-set-split"
import { setPageVerdict } from "@/lib/page-review"
import { resetForRerun } from "@/lib/reprocess"
import { isSyncLocked } from "@/lib/sync-lock"
import { saveTypedMetadata } from "@/lib/typed-metadata"
import { refreshVoiceSummary } from "@/lib/voice-summary"

export interface SortPlan {
  /** Pages to put in a set: `from` lists the sets they are in now (left out: all unsorted), `to` a set or "new". */
  place: Array<{ from?: string[]; to: string; pages: string[] }>
  merge: Array<{ from: string; into: string }>
  /**
   * Titles for the sets holding these pages, where the analysis reads a wrong
   * one, and the arrangers where a page of another song gave a wrong name (an
   * empty list for none). Saved as if typed on the set's page, so a later
   * analysis leaves them alone. Set once the moves are done and the set is
   * analyzed: a second run of the command.
   */
  titles: Array<{ page: string; title: string; arranger?: string[] }>
  /**
   * Pages of `place` that are set aside ("Ignorer") once they are in their set:
   * they belong with the song but are no part of it. The info sheet of a series
   * is one: its list of every instrument the series can be played on would give
   * the song false missing parts.
   */
  ignore: string[]
  /**
   * Pages to put on the voice `like` has, in the same set: one hidden as a copy
   * of a page it is not (page 1 behind page 2) is shown again by it, as "Flytt
   * denne versjonen til en stemme…" does. Waits for the analysis like `titles`,
   * since an analysis decides the copies again. `voice` gives another number
   * than `like` has, for a part no page is on yet (trombone 2 like trombone 1).
   */
  voices: Array<{ page: string; like: string; voice?: number }>
}

/** Reads a plan file's JSON. Throws on anything that is not a plan. */
export function parseSortPlan(value: unknown): SortPlan {
  const record = (v: unknown): Record<string, unknown> => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("Bad plan: expected an object")
    return Object.fromEntries(Object.entries(v))
  }
  const list = (v: unknown, what: string): unknown[] => {
    if (!Array.isArray(v)) throw new Error(`Bad plan: "${what}" is not a list`)
    return v
  }
  const id = (v: unknown): string => {
    if (typeof v !== "string" || !/^[A-Za-z0-9_-]{6,40}$/.test(v)) throw new Error(`Bad plan: not an id: ${JSON.stringify(v)}`)
    return v
  }
  const plan = record(value)
  const place = list(plan.place, "place").map((v) => {
    const entry = record(v)
    const pages = list(entry.pages, "pages").map(id)
    if (pages.length === 0) throw new Error("Bad plan: an entry with no pages")
    const to = entry.to === "new" ? "new" : id(entry.to)
    return entry.from === undefined ? { to, pages } : { from: list(entry.from, "from").map(id), to, pages }
  })
  const merge = list(plan.merge, "merge").map((v) => ({ from: id(record(v).from), into: id(record(v).into) }))
  const titles = list(plan.titles ?? [], "titles").map((v) => {
    const { page, title, arranger } = record(v)
    if (typeof title !== "string" || title.trim() === "") throw new Error("Bad plan: an empty title")
    if (arranger === undefined) return { page: id(page), title: title.trim() }
    const names = list(arranger, "arranger").map((name) => {
      if (typeof name !== "string" || name.trim() === "") throw new Error("Bad plan: an empty arranger")
      return name.trim()
    })
    return { page: id(page), title: title.trim(), arranger: names }
  })
  const voices = list(plan.voices ?? [], "voices").map((v) => {
    const { page, like, voice } = record(v)
    if (voice === undefined) return { page: id(page), like: id(like) }
    if (typeof voice !== "number" || !Number.isInteger(voice) || voice < 1) throw new Error("Bad plan: not a voice number")
    return { page: id(page), like: id(like), voice }
  })
  const pages = place.flatMap((p) => p.pages)
  if (new Set(pages).size !== pages.length) throw new Error("Bad plan: a page is listed twice")
  const ignore = list(plan.ignore ?? [], "ignore").map(id)
  if (ignore.some((page) => !pages.includes(page))) throw new Error("Bad plan: a page to ignore that is not placed")
  // A set that is merged away must not be used for anything else: the first
  // step leaves it busy or gone, and the plan would stop half way.
  const gone = merge.map((m) => m.from)
  const used = [...place.flatMap((p) => [...(p.from ?? []), p.to]), ...merge.map((m) => m.into)]
  if (new Set(gone).size !== gone.length || gone.some((g) => used.includes(g))) {
    throw new Error("Bad plan: a set that is merged away is used in another step")
  }
  return { place, merge, titles, ignore, voices }
}

export interface SortPlanState {
  /** Pages to take out of a set first, per set. */
  takeOut: Array<{ from: string; pages: string[] }>
  /** Pages to put in place, per target; every "new" is a set of its own. */
  putIn: Array<{ to: string; pages: string[] }>
  merge: Array<{ from: string; into: string }>
  /** Pages to set aside; `setId` when the page is in its place already. */
  ignore: Array<{ page: string; setId?: string }>
  /** Titles that can be set now, and how many wait for an analysis or a move. */
  retitle: Array<{ setId: string; was: string | null; title: string; arranger?: string[] }>
  titlesWaiting: number
  /** Voices that can be set now, and how many wait as titles do. */
  revoice: Array<{ setId: string; page: string; instrument: Voice; hidden: boolean }>
  voicesWaiting: number
  /** Why the plan cannot run. Nothing is written while there is one. */
  refused: string[]
  titles: Map<string, string>
  pagesDone: number
  mergesDone: number
}

interface Voice {
  name: string
  key: string
  voice: number
  clef?: string
}

/** The voice stored on a page, without which page of the voice it is. Null when it has none. */
function storedVoice(stored: unknown): Voice | null {
  if (typeof stored !== "object" || stored === null) return null
  const { pageIndex: _, ...rest } = stored as Voice & { pageIndex?: number }
  return rest
}

function sameVoice(a: Voice | null, b: Voice): boolean {
  return a !== null && a.name === b.name && a.key === b.key && a.voice === b.voice && a.clef === b.clef
}

async function holderIds(orgId: string): Promise<Set<string>> {
  const rows = await db
    .select({ id: ingestBatches.stagingNoteSetId })
    .from(ingestBatches)
    .where(and(eq(ingestBatches.orgId, orgId), eq(ingestBatches.status, "grouped"), gt(ingestBatches.unsortedPages, 0)))
  return new Set(rows.flatMap((r) => r.id ?? []))
}

/** What is left of the plan, read from the rows as they are now. */
export async function sortPlanState(orgId: string, plan: SortPlan): Promise<SortPlanState> {
  const wanted = plan.place.flatMap((p) => p.pages)
  const named = [...plan.place.flatMap((p) => [...(p.from ?? []), p.to]), ...plan.merge.flatMap((m) => [m.from, m.into])]
  const holders = await holderIds(orgId)
  const sets = await db
    .select({
      id: noteSets.id,
      title: noteSets.title,
      sync: noteSets.externalIngestStatus,
      pipelineStatus: noteSets.pipelineStatus,
    })
    .from(noteSets)
    .where(and(eq(noteSets.orgId, orgId), inArray(noteSets.id, named.filter((n) => n !== "new"))))
  const setById = new Map(sets.map((s) => [s.id, s]))
  const pages = await db
    .select({ id: files.id, setId: files.noteSetId, ignoredAt: files.ignoredAt })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .where(and(eq(noteSets.orgId, orgId), inArray(files.id, wanted)))
  const at = new Map(pages.map((p) => [p.id, p.setId]))

  const refused: string[] = []
  const busy = (setId: string) => {
    const status = setById.get(setId)?.pipelineStatus
    return status !== "done" && status !== "failed"
  }
  const check = (setId: string) => {
    const set = setById.get(setId)
    if (!set) {
      refused.push(`${setId}: no such set`)
      return
    }
    if (isSyncLocked(set.sync)) refused.push(`"${set.title}" is being sent to the archive`)
  }

  const takeOut = new Map<string, string[]>()
  const putIn: Array<{ to: string; pages: string[] }> = []
  const toIgnore = new Set(pages.filter((p) => p.ignoredAt === null && plan.ignore.includes(p.id)).map((p) => p.id))
  const ignore: SortPlanState["ignore"] = []
  let pagesDone = 0
  for (const entry of plan.place) {
    const left: string[] = []
    for (const page of entry.pages) {
      const now = at.get(page)
      if (now === undefined) refused.push(`page ${page}: not found`)
      else if (holders.has(now)) left.push(page)
      else if (entry.from?.includes(now)) {
        takeOut.set(now, [...(takeOut.get(now) ?? []), page])
        left.push(page)
      } else {
        pagesDone++
        // A run that stopped between the move and this.
        if (now && toIgnore.delete(page)) ignore.push({ page, setId: now })
      }
    }
    if (left.length === 0) continue
    if (entry.to !== "new") check(entry.to)
    const same = entry.to === "new" ? undefined : putIn.find((p) => p.to === entry.to)
    if (same) same.pages.push(...left)
    else putIn.push({ to: entry.to, pages: left })
  }
  ignore.push(...[...toIgnore].map((page) => ({ page })))
  const unfinished = new Set(ignore.flatMap((i) => i.setId ?? []))
  if (unfinished.size > 0) {
    const rows = await db
      .select({ title: noteSets.title, sync: noteSets.externalIngestStatus, status: noteSets.pipelineStatus })
      .from(noteSets)
      .where(inArray(noteSets.id, [...unfinished]))
    for (const set of rows) {
      if (isSyncLocked(set.sync)) refused.push(`"${set.title}" is being sent`)
      else if (set.status !== "done" && set.status !== "failed") refused.push(`"${set.title}" is still being analyzed, run again later`)
    }
  }
  for (const from of takeOut.keys()) {
    check(from)
    if (busy(from)) refused.push(`"${setById.get(from)?.title}" is still being analyzed, run again later`)
  }
  const merge = plan.merge.filter((m) => setById.has(m.from))
  for (const m of merge) {
    check(m.from)
    check(m.into)
    if (busy(m.from)) refused.push(`"${setById.get(m.from)?.title}" is still being analyzed, run again later`)
  }
  const moving = takeOut.size > 0 || putIn.length > 0 || merge.length > 0 || ignore.length > 0
  const retitle: SortPlanState["retitle"] = []
  let titlesWaiting = 0
  for (const { page, title, arranger } of plan.titles) {
    const [set] = await db
      .select({ id: noteSets.id, title: noteSets.title, arranger: noteSets.arranger, status: noteSets.pipelineStatus, sync: noteSets.externalIngestStatus })
      .from(files)
      .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
      .where(and(eq(files.id, page), eq(noteSets.orgId, orgId)))
    if (!set) refused.push(`page ${page}: not found`)
    else if (moving || set.status !== "done") titlesWaiting++
    else if (set.title === title && (!arranger || isDeepStrictEqual(set.arranger, arranger))) continue
    else if (isSyncLocked(set.sync)) refused.push(`"${set.title}" is being sent, its title is left alone`)
    else retitle.push({ setId: set.id, was: set.title, title, arranger })
  }
  const revoice: SortPlanState["revoice"] = []
  let voicesWaiting = 0
  for (const { page, like, voice } of plan.voices) {
    const rows = await db
      .select({ id: files.id, setId: noteSets.id, title: noteSets.title, status: noteSets.pipelineStatus, sync: noteSets.externalIngestStatus, instrument: files.assignedInstrument, behind: files.duplicateOfId })
      .from(files)
      .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
      .where(and(inArray(files.id, [page, like]), eq(noteSets.orgId, orgId)))
    const [own, model] = [rows.find((r) => r.id === page), rows.find((r) => r.id === like)]
    const wanted = storedVoice(model?.instrument)
    if (wanted && voice) wanted.voice = voice
    if (!own || !model) refused.push(`page ${own ? like : page}: not found`)
    else if (moving || own.status !== "done") voicesWaiting++
    else if (own.setId !== model.setId) refused.push(`page ${page} is not in the set of ${like}`)
    else if (!wanted) refused.push(`page ${like} has no voice`)
    else if (own.behind === null && sameVoice(storedVoice(own.instrument), wanted)) continue
    else if (isSyncLocked(own.sync)) refused.push(`"${own.title}" is being sent, its voices are left alone`)
    else revoice.push({ setId: own.setId, page, instrument: wanted, hidden: own.behind !== null })
  }
  return {
    ignore,
    retitle,
    titlesWaiting,
    revoice,
    voicesWaiting,
    takeOut: [...takeOut].map(([from, list]) => ({ from, pages: list })),
    putIn,
    merge,
    refused: [...new Set(refused)],
    titles: new Map(sets.map((s) => [s.id, s.title ?? s.id])),
    pagesDone,
    mergesDone: plan.merge.length - merge.length,
  }
}

export async function applySortPlan(orgId: string, state: SortPlanState, log: (line: string) => void): Promise<void> {
  if (state.refused.length > 0) throw new Error("The plan was refused")
  const name = (setId: string) => (setId === "new" ? "a new set" : `"${state.titles.get(setId)}"`)
  for (const { from, pages } of state.takeOut) {
    const { moved } = await movePagesToStaging(orgId, from, pages, { start: false })
    log(`took ${moved} pages out of ${name(from)}`)
  }
  for (const { to, pages } of state.putIn) {
    const { moved } = await placeStagingPages(orgId, pages, to === "new" ? { kind: "new" } : { kind: "existing", noteSetId: to })
    log(`put ${moved} pages in ${name(to)}`)
  }
  // Right after the moves: the sweep starts the analysis minutes later, and it
  // must not read these pages.
  for (const { page, setId } of state.ignore) {
    const [row] = await db.select({ setId: files.noteSetId }).from(files).where(eq(files.id, page))
    if (!row?.setId) throw new Error(`page ${page}: not found`)
    await setPageVerdict({ noteSetId: row.setId, fileId: page, verdict: "ignored", by: null })
    if (setId) await resetForRerun(setId, orgId)
    log(`set page ${page} aside`)
  }
  for (const { from, into } of state.merge) {
    await mergeNoteSetInto(orgId, from, into)
    log(`merged ${name(from)} into ${name(into)}`)
  }
  for (const { setId, title, arranger } of state.retitle) {
    await saveTypedMetadata(setId, orgId, { title, arranger })
    log(`titled "${title}"${arranger ? `, arranger: ${arranger.join(", ") || "none"}` : ""}`)
  }
  for (const { page, instrument, hidden } of state.revoice) {
    await db
      .update(files)
      .set({
        assignedInstrument: instrument,
        assignedInstrumentSource: "manual",
        pageCategory: "instrument",
        pageCategorySource: "manual",
        voiceUnassignedAt: null,
        duplicateOfId: null,
        updatedAt: new Date(),
      })
      .where(eq(files.id, page))
    log(`page ${page} is ${instrument.name} ${instrument.voice}${hidden ? ", shown again" : ""}`)
  }
  for (const setId of new Set(state.revoice.map((r) => r.setId))) await refreshVoiceSummary(setId)
}
