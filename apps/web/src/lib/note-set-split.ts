/**
 * Moving some pages of a note set into another set: "Flytt til…" on the
 * set's page, for a PDF or a drop that held pages of more than one song
 * (docs/spec.md, *Batch ingestion* → *Moving pages between sets*; docs/
 * use-cases.md, UC-6b). The counterpart of `mergeNoteSetInto`
 * (lib/note-set-merge.ts), which moves every page and deletes the emptied set.
 *
 * Blobs are keyed by file id, so a move is a DB update: the page rows and
 * their file stage runs re-point, and only Phase 2 (dedupe, analyze, store)
 * runs again, on both sets. A source PDF stays shared by pages in two sets;
 * deleting a set only deletes source blobs no other page refers to.
 *
 * `applySplitSuggestion` is "Del opp" on the split analysis suggested
 * (lib/split-suggestion.ts): every piece but the largest moves to a new set
 * through the same primitive, and the source is analyzed again once.
 */
import { db } from "@/db/index"
import { files, ingestBatches, noteSets, stageRuns } from "@/db/schema"
import { and, eq, inArray, ne, sql } from "drizzle-orm"
import { createId } from "@/lib/ids"
import { MOVED_CHANNEL } from "@/lib/batch-labels"
import { kickReadyCheck } from "@/lib/ingest-kick"
import { rerunNoteSetPipeline, resetForRerun } from "@/lib/reprocess"
import { stampPagesAdded } from "@/lib/note-set-ready"
import { assertCanCreateNoteSet } from "@/lib/org-plan"
import { recordNoteSetsCreated } from "@/lib/org-usage"
import { planPageMove, type PageMovePlan } from "@/lib/page-move-plan"
import { parseSplitSuggestion, planSplit } from "@/lib/split-suggestion"
import { parseOutcome } from "@/lib/ingest-grouping"

export type MoveTarget = { kind: "new" } | { kind: "existing"; noteSetId: string }

interface SourceSet {
  id: string
  pipelineStatus: string
  storageMode: "local" | "remote"
  coverFileId: string | null
}

interface SourceRow {
  id: string
  duplicateOfId: string | null
  status: "pending" | "processing" | "done" | "failed"
}

function isTerminal(pipelineStatus: string): boolean {
  return pipelineStatus === "done" || pipelineStatus === "failed"
}

/** The source set, settled. Throws with a message the UI shows. */
async function loadSource(orgId: string, sourceId: string): Promise<SourceSet> {
  const source = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, sourceId), eq(noteSets.orgId, orgId)),
    columns: { id: true, pipelineStatus: true, storageMode: true, coverFileId: true },
  })
  if (!source) throw new Error("Fant ikke notesettet")
  // A set still being analyzed would have its run torn out from under it.
  if (!isTerminal(source.pipelineStatus)) throw new Error("Vent til notesettet er ferdig behandlet")
  return source
}

async function loadRows(sourceId: string): Promise<SourceRow[]> {
  return db
    .select({ id: files.id, duplicateOfId: files.duplicateOfId, status: files.status })
    .from(files)
    .where(eq(files.noteSetId, sourceId))
}

/** The pages that move for a pick, checked against the set's rows. */
function checkedPlan(rows: SourceRow[], fileIds: string[], opts: { follow?: boolean } = {}): PageMovePlan {
  const selected = new Set(fileIds)
  const known = new Set(rows.map((r) => r.id))
  if (selected.size === 0 || ![...selected].every((id) => known.has(id))) {
    throw new Error("Fant ikke alle sidene i notesettet")
  }
  const plan = planPageMove(rows, selected, opts)
  const movedSet = new Set(plan.movedIds)
  if (rows.some((r) => movedSet.has(r.id) && (r.status === "pending" || r.status === "processing"))) {
    throw new Error("Vent til sidene er ferdig behandlet")
  }
  return plan
}

/** Re-point the planned rows and their stage runs, and stamp both sets. */
async function applyMove(
  source: SourceSet,
  targetId: string,
  plan: PageMovePlan,
  opts: { stampTarget: boolean } = { stampTarget: true },
): Promise<void> {
  const movedSet = new Set(plan.movedIds)
  const now = new Date()
  await db
    .update(files)
    .set({ noteSetId: targetId, updatedAt: now })
    .where(and(eq(files.noteSetId, source.id), inArray(files.id, plan.movedIds)))
  if (plan.unlinkIds.length > 0) {
    await db
      .update(files)
      .set({ duplicateOfId: null, updatedAt: now })
      .where(inArray(files.id, plan.unlinkIds))
  }
  await db.update(stageRuns).set({ noteSetId: targetId }).where(inArray(stageRuns.fileId, plan.movedIds))

  // The pages the source was approved with are not all there any more, so
  // the sign-off is withdrawn; the re-analysis afterwards refreshes the rest.
  await db
    .update(noteSets)
    .set({
      ...(source.coverFileId != null && movedSet.has(source.coverFileId) ? { coverFileId: null } : {}),
      approvedAt: null,
      approvedBy: null,
      updatedAt: now,
    })
    .where(eq(noteSets.id, source.id))
  // New pages send the target back to review (docs/use-cases.md, *Status*)
  // and back to processing: the stamp is what the derived status and the
  // ready-check read, since moved pages keep their old created_at. A
  // staging holder is never analyzed, so it gets no stamp.
  if (opts.stampTarget) await stampPagesAdded(targetId, now)
}

/**
 * Move `fileIds` (pages of `sourceId`) to a new set, or into an existing one.
 * Returns the set the pages are in now. Throws with a message the UI shows.
 */
export async function movePages(
  orgId: string,
  sourceId: string,
  fileIds: string[],
  target: MoveTarget,
): Promise<{ targetId: string; moved: number }> {
  const source = await loadSource(orgId, sourceId)
  const rows = await loadRows(sourceId)
  const plan = checkedPlan(rows, fileIds)
  if (plan.movedIds.length === rows.length) {
    throw new Error("Velg færre sider. Hele notesettet flyttes med «Hører til…» eller «Slå sammen».")
  }

  const targetId = await resolveTarget(orgId, source, target)
  await applyMove(source, targetId, plan)

  await rerunNoteSetPipeline(sourceId, orgId)
  kickReadyCheck(targetId, orgId)

  return { targetId, moved: plan.movedIds.length }
}

/**
 * Move pages of several sets into one that exists, for gathering by a line of
 * text (lib/text-gather.ts). Every check is done before the first page moves,
 * and each set is analyzed again once, which `movePages` per source could not
 * do: the target is in analysis after the first. `first` runs between the
 * checks and the move. Returns the rows that moved, duplicates included.
 */
export async function movePagesFromSets(
  orgId: string,
  picks: Array<{ sourceId: string; fileIds: string[] }>,
  targetId: string,
  first: () => Promise<void> = async () => {},
): Promise<Array<{ sourceId: string; movedIds: string[] }>> {
  const moves: Array<{ source: SourceSet; plan: PageMovePlan }> = []
  for (const pick of picks) {
    const source = await loadSource(orgId, pick.sourceId)
    const rows = await loadRows(source.id)
    const plan = checkedPlan(rows, pick.fileIds)
    if (plan.movedIds.length === rows.length) throw new Error("Hele notesettet flyttes med «Slå sammen».")
    await resolveTarget(orgId, source, { kind: "existing", noteSetId: targetId })
    moves.push({ source, plan })
  }
  await first()
  for (const { source, plan } of moves) await applyMove(source, targetId, plan)
  for (const { source } of moves) await rerunNoteSetPipeline(source.id, orgId)
  if (moves.length > 0) kickReadyCheck(targetId, orgId)
  return moves.map(({ source, plan }) => ({ sourceId: source.id, movedIds: plan.movedIds }))
}

/**
 * Put pages of `sourceId` back where they came from, for "Angre" on a gather:
 * each group to its own set, or to the staging area (`toId` null). Exactly the
 * named pages move. A source left empty is deleted.
 */
export async function returnPages(
  orgId: string,
  sourceId: string,
  groups: Array<{ toId: string | null; fileIds: string[] }>,
): Promise<{ sourceDeleted: boolean }> {
  const source = await loadSource(orgId, sourceId)
  const rows = await loadRows(sourceId)
  const plans: Array<{ toId: string | null; plan: PageMovePlan }> = []
  let remaining = rows
  for (const group of groups) {
    const plan = checkedPlan(remaining, group.fileIds, { follow: false })
    if (group.toId) await resolveTarget(orgId, source, { kind: "existing", noteSetId: group.toId })
    const moved = new Set(plan.movedIds)
    plans.push({ toId: group.toId, plan })
    remaining = remaining.filter((r) => !moved.has(r.id))
  }
  for (const { toId, plan } of plans) {
    if (toId) {
      await applyMove(source, toId, plan)
      kickReadyCheck(toId, orgId)
    } else {
      await moveToHolder(orgId, source, plan)
    }
  }
  const sourceDeleted = remaining.length === 0
  if (sourceDeleted) await deleteEmptiedSet(orgId, sourceId)
  else await rerunNoteSetPipeline(sourceId, orgId)
  return { sourceDeleted }
}

/**
 * "Flytt til usorterte": move `fileIds` (pages of `sourceId`) to the staging
 * area. They go to a new holder: the staging set of a `moved` batch that is
 * `grouped` from the start and counts them as unsorted, so everything that
 * treats unsorted pages (the staging page, later batches sorting them again,
 * placing them by hand) treats these the same. The batch remembers the
 * source, which grouping never matches them back into on its own. When
 * every page goes, the emptied source is deleted (`sourceDeleted`), as a
 * merge deletes the set it empties. Throws with a message the UI shows.
 * `start: false` resets the source without starting its analysis, for a
 * script (lib/sort-plan.ts).
 */
export async function movePagesToStaging(
  orgId: string,
  sourceId: string,
  fileIds: string[],
  opts: { start: boolean } = { start: true },
): Promise<{ batchId: string; moved: number; sourceDeleted: boolean }> {
  const source = await loadSource(orgId, sourceId)
  const rows = await loadRows(sourceId)
  const plan = checkedPlan(rows, fileIds)
  const sourceDeleted = plan.movedIds.length === rows.length
  const batchId = await moveToHolder(orgId, source, plan)
  if (sourceDeleted) await deleteEmptiedSet(orgId, sourceId)
  else if (opts.start) await rerunNoteSetPipeline(sourceId, orgId)
  else await resetForRerun(sourceId, orgId)
  return { batchId, moved: plan.movedIds.length, sourceDeleted }
}

/** Move the planned pages of `source` to a new holder in the staging area. */
async function moveToHolder(orgId: string, source: SourceSet, plan: PageMovePlan): Promise<string> {
  const named = await db.query.noteSets.findFirst({
    where: eq(noteSets.id, source.id),
    columns: { title: true, ingestTitle: true },
  })

  // The batch row first: from the moment the holder exists, it is a holder
  // (lib/staging-sets.ts), never a set to list or analyze.
  const batchId = createId()
  const holderId = createId()
  const now = new Date()
  await db.insert(ingestBatches).values({
    id: batchId,
    orgId,
    channel: MOVED_CHANNEL,
    status: "grouped",
    quietAt: now,
    closedAt: now,
    groupedAt: now,
    // Nothing to tell anyone by email: a person did this.
    notifiedAt: now,
    stagingNoteSetId: holderId,
    unsortedPages: plan.movedIds.length,
    movedFromNoteSetId: source.id,
    outcome: [],
  })
  await db.insert(noteSets).values({
    id: holderId,
    orgId,
    storageMode: source.storageMode,
    title: `Flyttet fra «${named?.title ?? named?.ingestTitle ?? "Uten tittel"}»`,
    ingestBatchId: batchId,
  })
  await applyMove(source, holderId, plan, { stampTarget: false })
  return batchId
}

/**
 * "Flytt til usorterte" in a set's menu: every page of `sourceId` goes to the
 * staging area and the emptied set is deleted (`movePagesToStaging`).
 */
export async function moveNoteSetToStaging(
  orgId: string,
  sourceId: string,
): Promise<{ batchId: string; moved: number }> {
  const rows = await loadRows(sourceId)
  const { batchId, moved } = await movePagesToStaging(orgId, sourceId, rows.map((r) => r.id))
  return { batchId, moved }
}

/**
 * Delete a set every page was moved out of: its own analysis, the row, and
 * its place in any batch's outcome, so a batch waiting on it to notify does
 * not wait on a set that is gone. No blobs: they went with the pages.
 */
async function deleteEmptiedSet(orgId: string, noteSetId: string): Promise<void> {
  await db.delete(stageRuns).where(eq(stageRuns.noteSetId, noteSetId))
  await db.delete(noteSets).where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
  const waiting = await db
    .select({ id: ingestBatches.id, outcome: ingestBatches.outcome })
    .from(ingestBatches)
    .where(sql`${ingestBatches.outcome} @> ${JSON.stringify([{ noteSetId }])}::jsonb`)
  for (const batch of waiting) {
    const next = parseOutcome(batch.outcome).filter((o) => o.noteSetId !== noteSetId)
    await db.update(ingestBatches).set({ outcome: next }).where(eq(ingestBatches.id, batch.id))
  }
}

/**
 * Move several groups of pages out of `sourceId`, each to a new set of its
 * own, and analyze the source again once. The groups must not overlap, and
 * some pages must stay. Returns the new sets in the groups' order.
 */
export async function splitPages(
  orgId: string,
  sourceId: string,
  groups: string[][],
): Promise<Array<{ targetId: string; moved: number }>> {
  const source = await loadSource(orgId, sourceId)
  const rows = await loadRows(sourceId)

  // Plan every group against the rows the earlier groups leave behind, so
  // a page (or a duplicate child following its primary) moves once.
  const plans: PageMovePlan[] = []
  let remaining = rows
  for (const group of groups) {
    const plan = checkedPlan(remaining, group)
    const moved = new Set(plan.movedIds)
    plans.push(plan)
    remaining = remaining.filter((r) => !moved.has(r.id))
  }
  if (remaining.length === 0) {
    throw new Error("Velg færre sider. Hele notesettet flyttes med «Hører til…» eller «Slå sammen».")
  }

  const results: Array<{ targetId: string; moved: number }> = []
  for (const plan of plans) {
    const targetId = await resolveTarget(orgId, source, { kind: "new" })
    await applyMove(source, targetId, plan)
    results.push({ targetId, moved: plan.movedIds.length })
  }

  await rerunNoteSetPipeline(sourceId, orgId)
  for (const r of results) kickReadyCheck(r.targetId, orgId)
  return results
}

/**
 * "Del opp": apply the split the set's analysis suggested. The largest
 * piece keeps this set; the others become new sets. The suggestion is
 * cleared here so the page stops offering it at once; the re-analysis
 * writes a fresh one if anything is left to split. Throws when there is no
 * suggestion to apply (pages moved or deleted since).
 */
export async function applySplitSuggestion(
  orgId: string,
  noteSetId: string,
): Promise<Array<{ targetId: string; moved: number }>> {
  const row = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { splitSuggestion: true },
  })
  if (!row) throw new Error("Fant ikke notesettet")
  const suggestion = parseSplitSuggestion(row.splitSuggestion)
  if (!suggestion) throw new Error("Det er ikke lenger noe forslag om å dele opp notesettet")

  const present = await db.select({ id: files.id }).from(files).where(eq(files.noteSetId, noteSetId))
  const plan = planSplit(suggestion, new Set(present.map((r) => r.id)))
  if (!plan) throw new Error("Det er ikke lenger noe forslag om å dele opp notesettet")

  const results = await splitPages(orgId, noteSetId, plan.groups)
  await db
    .update(noteSets)
    .set({ splitSuggestion: null, updatedAt: new Date() })
    .where(eq(noteSets.id, noteSetId))
  return results
}

/** "Avvis": the suggestion is kept for diagnostics, but not shown again. */
export async function dismissSplitSuggestion(orgId: string, noteSetId: string): Promise<void> {
  await db
    .update(noteSets)
    .set({ splitSuggestionDismissedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)))
}

async function resolveTarget(
  orgId: string,
  source: { id: string; storageMode: "local" | "remote" },
  target: MoveTarget,
): Promise<string> {
  if (target.kind === "new") {
    await assertCanCreateNoteSet(orgId)
    const id = createId()
    // Same storage mode as the source: the page blobs are read through the
    // set's provider, and they stay where they were written.
    await db.insert(noteSets).values({ id, orgId, storageMode: source.storageMode })
    await recordNoteSetsCreated(orgId)
    return id
  }
  if (target.noteSetId === source.id) throw new Error("Sidene er allerede i dette notesettet")
  const existing = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, target.noteSetId), eq(noteSets.orgId, orgId)),
    columns: { id: true, pipelineStatus: true, storageMode: true },
  })
  if (!existing) throw new Error("Fant ikke notesettet")
  if (!isTerminal(existing.pipelineStatus)) throw new Error("Vent til notesettet er ferdig behandlet")
  if (existing.storageMode !== source.storageMode) throw new Error("Notesettene lagres på ulike måter")
  // A staging set of a batch still arriving or being sorted is not a note set yet.
  const staging = await db
    .select({ id: ingestBatches.id })
    .from(ingestBatches)
    .where(and(eq(ingestBatches.stagingNoteSetId, existing.id), ne(ingestBatches.status, "grouped")))
    .limit(1)
  if (staging.length > 0) throw new Error("Notesettet tar fremdeles imot filer")
  return existing.id
}
