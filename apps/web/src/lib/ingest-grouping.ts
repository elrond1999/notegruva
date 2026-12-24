/**
 * Sorting a closed batch into songs, and each song into a note set.
 *
 * Runs from the staging set's ready-check once the batch is closed and every
 * page is terminal (note-set-ready.ts). Reads the stored OCR of each page,
 * parses a title, page type and credits per page (no new OCR), maps each
 * page back to the uploaded file it came from, and hands the files to
 * `groupPages` from core, which cuts multi-song files and groups the pieces.
 * Each group is then matched against the org's existing note sets and either
 * added to one, made a new set, or made a new set marked "Trenger tilsyn".
 *
 * A group with no readable title is not placed: its pages stay in the
 * staging set as the batch's **unsorted pages**, shown under Filer, until
 * someone places them (`placeUnsortedPages`) or a later batch brings
 * evidence for them: a matching title, or the same catalog number in the
 * footer. See docs/spec.md, *Batch ingestion* →
 * *Grouping* and *Unsorted pages*.
 *
 * Pages move by updating `note_set_id`: blobs are keyed by file id, so
 * nothing is copied.
 */
import { db } from "@/db/index"
import {
  emailDeliveries,
  files,
  ingestBatchDocuments,
  ingestBatches,
  noteSets,
  stageRuns,
} from "@/db/schema"
import { and, asc, eq, gt, inArray, isNull, ne, notInArray, sql } from "drizzle-orm"
import { createId } from "@/lib/ids"
import { browserId, moveOnce, pagesAreIn, type DbOrTx } from "@/lib/move-once"
import { hasNumberedParts } from "@/lib/edition-links"
import { songTitle } from "@/lib/editions"
import { recordNoteSetsCreated } from "@/lib/org-usage"
import { stagingSetsNotYetNoteSets } from "@/lib/staging-sets"
import { isSyncLocked, SYNC_LOCKED_MESSAGE } from "@/lib/sync-lock"
import {
  groupPages,
  matchExistingSet,
  pagesNamedBy,
  separateEditions,
  unattendedMergeTarget,
  type DocumentEvidence,
  type ExistingSet,
  type SetMatch,
} from "@notegruva/core/pipeline"
import { pipelineLog } from "@/lib/pipeline-log"
import { planPageMove } from "@/lib/page-move-plan"
import { readPageEvidence } from "@/lib/staged-page-evidence"

export interface BatchRow {
  id: string
  orgId: string
  status: "open" | "closed" | "grouped"
  /** Pages still in the staging set after grouping (lib/staging-sets.ts). */
  unsortedPages: number
}

/** Why a set is in "Trenger tilsyn". `similar`: a set with the same title
 *  (and not another arranger) exists, or one with a similar title and the
 *  same arranger; found at grouping or after analysis
 *  (lib/note-set-duplicates.ts). Pages are not merged into it unasked,
 *  except printer scans over SFTP (see `groupBatch`).
 *  `no-title` is no longer produced:
 *  such pages stay unsorted instead; older sets may still carry it. */
export type ReviewReason = "no-title" | "ambiguous" | "similar"

export interface OutcomeEntry {
  noteSetId: string
  kind: "new" | "added" | "review"
}

/** Read a batch's stored outcome defensively (it is jsonb). */
export function parseOutcome(value: unknown): OutcomeEntry[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return []
    const { noteSetId, kind } = entry as { noteSetId?: unknown; kind?: unknown }
    if (typeof noteSetId !== "string") return []
    if (kind !== "new" && kind !== "added" && kind !== "review") return []
    return [{ noteSetId, kind }]
  })
}

/** The batch a note set is the staging set of, if any. */
export async function findBatchByStagingSet(noteSetId: string): Promise<BatchRow | null> {
  const row = await db.query.ingestBatches.findFirst({
    where: eq(ingestBatches.stagingNoteSetId, noteSetId),
    columns: { id: true, orgId: true, status: true, unsortedPages: true },
  })
  return row ?? null
}

/** How long grouping holds the staging set's upload gate: long enough that a
 *  concurrent ready-check cannot start Phase 2 on it mid-move. */
const GROUPING_GATE_MS = 120_000

/**
 * The uploaded document each page row belongs to: the one with the largest
 * `sortStart` at or below the row's `sort_order`. Multi-voice slices sit
 * between their parent page and the next, so they map to the right document
 * too. Exported for tests.
 */
export function assignRowsToDocuments<T extends { sortOrder: number }>(
  rows: T[],
  documents: Array<{ id: string; sortStart: number }>,
): Map<string, T[]> {
  const ordered = [...documents].sort((a, b) => a.sortStart - b.sortStart)
  const byDocument = new Map<string, T[]>(ordered.map((d) => [d.id, []]))
  for (const row of rows) {
    const owner = ordered.filter((d) => d.sortStart <= row.sortOrder).at(-1) ?? ordered[0]
    if (owner) byDocument.get(owner.id)?.push(row)
  }
  return byDocument
}

/**
 * The pages of one staging set as grouping evidence: one document per
 * uploaded file, in upload order, each page with what the parser reads on
 * it. Every row is a page, failed ones included (they travel with their
 * neighbours and carry no title). With no recorded documents, the whole set
 * is treated as one file.
 */
async function loadStagingEvidence(
  stagingId: string,
  documents: Array<{ id: string; sortStart: number }>,
  /** Leave out pages a person ignored in the staging area: they wait for
   *  nothing, so a later batch never sorts them into a set. */
  skipIgnored = false,
): Promise<DocumentEvidence[]> {
  const rows = await db
    .select({ id: files.id, sortOrder: files.sortOrder })
    .from(files)
    .where(and(eq(files.noteSetId, stagingId), skipIgnored ? isNull(files.ignoredAt) : undefined))
    .orderBy(asc(files.sortOrder))
  if (rows.length === 0) return []
  const parsed = await readPageEvidence(rows.map((r) => r.id))
  const docs = documents.length > 0 ? documents : [{ id: `${stagingId}:all`, sortStart: 0 }]
  const rowsByDocument = assignRowsToDocuments(rows, docs)
  return docs.map((d) => ({
    id: d.id,
    pages: (rowsByDocument.get(d.id) ?? []).map((row) => {
      const page = parsed.get(row.id)
      return {
        id: row.id,
        title: page?.title ?? "",
        pageType: page?.pageType ?? null,
        arrangers: page?.arrangers ?? [],
        credited: page?.credited ?? false,
        fingerprints: page?.fingerprints ?? [],
        runningTitles: page?.runningTitles ?? [],
        ...(page && page.numberedPart !== null ? { numberedPart: page.numberedPart } : {}),
      }
    }),
  }))
}

async function loadDocuments(batchId: string): Promise<Array<{ id: string; sortStart: number }>> {
  return db
    .select({ id: ingestBatchDocuments.id, sortStart: ingestBatchDocuments.sortStart })
    .from(ingestBatchDocuments)
    .where(eq(ingestBatchDocuments.batchId, batchId))
    .orderBy(asc(ingestBatchDocuments.sortStart))
}

/**
 * The org's earlier batches that still hold unsorted pages, oldest first.
 * Their pages are tried again with every later batch: a page that reads a
 * title of the new batch, or carries its catalog number, joins that song.
 */
async function loadUnsortedBatches(
  orgId: string,
  excludeBatchId: string,
): Promise<
  Array<{ id: string; stagingNoteSetId: string; movedFromNoteSetId: string | null; channel: string }>
> {
  return db
    .select({
      id: ingestBatches.id,
      stagingNoteSetId: ingestBatches.stagingNoteSetId,
      movedFromNoteSetId: ingestBatches.movedFromNoteSetId,
      channel: ingestBatches.channel,
    })
    .from(ingestBatches)
    .where(
      and(
        eq(ingestBatches.orgId, orgId),
        eq(ingestBatches.status, "grouped"),
        gt(ingestBatches.unsortedPages, 0),
        ne(ingestBatches.id, excludeBatchId),
      ),
    )
    .orderBy(asc(ingestBatches.createdAt))
}

/**
 * The org's note sets a group may belong to: every set except the staging
 * sets that are not note sets (this batch's own, those of batches still
 * being ingested, and holders of unsorted pages). A set analysis has not
 * named yet is matched on the OCR title grouping gave it. `locked` holds the
 * ones the Styreportalen sync holds, which get no pages (lib/sync-lock.ts).
 */
async function loadExistingSets(
  orgId: string,
  stagingId: string,
): Promise<{ sets: ExistingSet[]; locked: Set<string> }> {
  const rows = await db
    .select({
      id: noteSets.id,
      title: noteSets.title,
      ingestTitle: noteSets.ingestTitle,
      arranger: noteSets.arranger,
      externalIngestStatus: noteSets.externalIngestStatus,
      editionOfNoteSetId: noteSets.editionOfNoteSetId,
      numbered: hasNumberedParts,
    })
    .from(noteSets)
    .where(
      and(
        eq(noteSets.orgId, orgId),
        ne(noteSets.id, stagingId),
        notInArray(noteSets.id, stagingSetsNotYetNoteSets(orgId)),
      ),
    )
  return {
    sets: rows.map((r) => ({
      id: r.id,
      title: songTitle(r) ?? r.ingestTitle,
      arrangers: r.arranger ?? [],
      editionOf: r.editionOfNoteSetId,
      numbered: r.numbered,
    })),
    locked: new Set(rows.filter((r) => isSyncLocked(r.externalIngestStatus)).map((r) => r.id)),
  }
}

async function movePages(fileIds: string[], noteSetId: string, on: DbOrTx = db): Promise<void> {
  if (fileIds.length === 0) return
  await on
    .update(files)
    .set({ noteSetId, updatedAt: new Date() })
    .where(inArray(files.id, fileIds))
  await on.update(stageRuns).set({ noteSetId }).where(inArray(stageRuns.fileId, fileIds))
}

/**
 * What a staging set holds once pages have been moved out of it. An emptied
 * one is dropped, since it was never a note set: an email's delivery row is
 * pointed at where its pages went first. Returns the pages left.
 */
async function settleStagingSet(
  stagingId: string,
  pagesWentTo: string | null,
  on: DbOrTx = db,
): Promise<number> {
  const [{ count }] = await on
    .select({ count: sql<number>`count(*)::int` })
    .from(files)
    .where(eq(files.noteSetId, stagingId))
  if (count > 0) return count
  await on
    .update(emailDeliveries)
    .set({ noteSetId: pagesWentTo })
    .where(eq(emailDeliveries.noteSetId, stagingId))
  await on.delete(stageRuns).where(eq(stageRuns.noteSetId, stagingId))
  await on.delete(noteSets).where(eq(noteSets.id, stagingId))
  return 0
}

function uniqueOutcome(outcome: OutcomeEntry[]): OutcomeEntry[] {
  return outcome.filter((entry, i) => outcome.findIndex((o) => o.noteSetId === entry.noteSetId) === i)
}

/**
 * Group a closed batch into note sets. Returns the ids of every set that
 * received pages, so the caller can run their ready-checks, or null when
 * another caller already grouped it. An empty list with pages left unsorted
 * means nothing will run: the caller sends the batch's notification itself.
 */
export async function groupBatch(batchId: string, orgId: string): Promise<string[] | null> {
  // Claim the batch: only one caller moves to `grouped`.
  const [claimed] = await db
    .update(ingestBatches)
    .set({ status: "grouped", groupedAt: new Date() })
    .where(
      and(
        eq(ingestBatches.id, batchId),
        eq(ingestBatches.orgId, orgId),
        eq(ingestBatches.status, "closed"),
      ),
    )
    .returning({
      stagingNoteSetId: ingestBatches.stagingNoteSetId,
      titleHint: ingestBatches.titleHint,
      channel: ingestBatches.channel,
    })
  if (!claimed) return null
  const stagingId = claimed.stagingNoteSetId

  // A concurrent ready-check now sees `grouped` and would start Phase 2 on the
  // staging set with every page still in it. Hold the gate until we're done.
  await db
    .update(noteSets)
    .set({ uploadingUntil: new Date(Date.now() + GROUPING_GATE_MS), updatedAt: new Date() })
    .where(eq(noteSets.id, stagingId))

  // Earlier batches' unsorted pages are grouped together with this batch's
  // files, marked `earlier`: such a page joins a group only with evidence (a
  // matching title, or the same catalog number), never because of where it
  // sits. `homeOf` remembers which staging set each page sits in, so
  // unplaced pages can be counted per batch afterwards.
  const earlier = await loadUnsortedBatches(orgId, batchId)
  const evidence: DocumentEvidence[] = []
  const homeOf = new Map<string, string>()
  // Pages a person moved out of a set into the staging area: they are never
  // added back to it unasked, since someone said they don't belong there.
  const movedOutOf = new Map<string, string>()
  // Pages that did not come from the printer: a person dropped, emailed or
  // moved them, so they are never added to a set unasked, also when a later
  // printer scan is what gets them sorted.
  const fromAPerson = new Set<string>()
  for (const batch of earlier) {
    const loaded = await loadStagingEvidence(batch.stagingNoteSetId, await loadDocuments(batch.id), true)
    const docs = loaded.map((doc) => ({ ...doc, earlier: true }))
    evidence.push(...docs)
    for (const doc of docs) {
      for (const page of doc.pages) {
        homeOf.set(page.id, batch.stagingNoteSetId)
        if (batch.movedFromNoteSetId) movedOutOf.set(page.id, batch.movedFromNoteSetId)
        if (batch.channel !== "sftp") fromAPerson.add(page.id)
      }
    }
  }
  const documents = await loadDocuments(batchId)
  const own = await loadStagingEvidence(stagingId, documents)
  evidence.push(...own)
  for (const doc of own) {
    for (const page of doc.pages) {
      homeOf.set(page.id, stagingId)
      if (claimed.channel !== "sftp") fromAPerson.add(page.id)
    }
  }

  const { sets: existing, locked } = await loadExistingSets(orgId, stagingId)
  const pageById = new Map(evidence.flatMap((doc) => doc.pages).map((page) => [page.id, page]))
  const groups = separateEditions(groupPages(evidence, { titleHint: claimed.titleHint }), pageById, existing)
  // Who decides where matching pages go (decided 2026-11-10):
  // - A drop on the home page or an email has a person behind it, so pages
  //   never go into an existing set without asking. Even a sure match is only
  //   the first candidate offered in "Trenger tilsyn".
  // - Printer scans over SFTP have nobody watching, and one song often
  //   arrives as several scan jobs. They are added to the one set with the
  //   same title, unless it names another arranger (`unattendedMergeTarget`).
  //   A set the Styreportalen sync holds, or one the pages were moved out
  //   of, gets no pages: those wait in "Trenger tilsyn" like any other.
  // The rule follows the pages, not the batch that happens to sort them:
  // unsorted pages of an earlier drop that a printer scan now names still ask.
  const addTo = (match: SetMatch, pageIds: string[]): string | null => {
    const id = unattendedMergeTarget(match)
    if (id === null || locked.has(id)) return null
    return pageIds.some((pageId) => fromAPerson.has(pageId) || movedOutOf.get(pageId) === id) ? null : id
  }
  const reviewFor = (match: SetMatch): { reason: ReviewReason; ids: string[] } | null => {
    if (match.kind === "none") return null
    if (match.kind === "match") return { reason: "similar", ids: [match.id] }
    return { reason: match.kind, ids: match.ids }
  }

  const staging = await db.query.noteSets.findFirst({
    where: eq(noteSets.id, stagingId),
    columns: { storageMode: true },
  })
  const outcome: OutcomeEntry[] = []
  // Unsure groups stay where they are, loose: a weak title is not enough to
  // start a set. For printer scans, a weak title that finds one existing set
  // (a continuation page reading "Loch Lomond" next to a Loch Lomond set)
  // sends the pages that title speaks for there; the rest of the group is
  // only there by scan order and is easier to place by hand. Decided once,
  // before the loop adds new sets to `existing`, so the pages moved are the
  // pages counted here. The staging set can only become the first new set
  // when none of its own pages stay behind in it.
  const weakPlacements = new Map(
    groups.flatMap((group) => {
      if (group.unsure === null) return []
      for (const title of group.titles) {
        const pageIds = pagesNamedBy(group.pageIds.flatMap((id) => pageById.get(id) ?? []), title)
        if (pageIds.length === 0) continue
        const target = addTo(matchExistingSet({ title, arrangers: group.arrangers }, existing), pageIds)
        if (target !== null) return [[group, { target, pageIds }] as const]
      }
      return []
    }),
  )
  const unsortedIds = groups.flatMap((group) => {
    if (group.unsure === null) return []
    const placed = new Set(weakPlacements.get(group)?.pageIds)
    return group.pageIds.filter((id) => !placed.has(id))
  })
  const unsortedHere = unsortedIds.filter((id) => homeOf.get(id) === stagingId).length
  let stagingUsed = false
  let regrouped = 0

  for (const group of groups) {
    const weak = weakPlacements.get(group)
    if (group.unsure !== null && !weak) continue
    const pageIds = weak?.pageIds ?? group.pageIds
    const match = matchExistingSet(group, existing)
    const target = weak ? weak.target : addTo(match, pageIds)
    regrouped += pageIds.filter((id) => homeOf.get(id) !== stagingId).length

    if (target !== null) {
      await movePages(pageIds, target)
      await db
        .update(noteSets)
        .set({ pagesAddedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(noteSets.id, target), eq(noteSets.orgId, orgId)))
      outcome.push({ noteSetId: target, kind: "added" })
      continue
    }

    const review = reviewFor(match)
    const reviewReason = review?.reason ?? null
    const fields = {
      // The staging title only meant "still arriving"; analysis names the set.
      title: null,
      ingestTitle: group.title,
      reviewReason,
      reviewCandidates: review?.ids ?? null,
      updatedAt: new Date(),
    }
    let noteSetId: string
    if (!stagingUsed && unsortedHere === 0) {
      stagingUsed = true
      noteSetId = stagingId
      await db.update(noteSets).set(fields).where(eq(noteSets.id, stagingId))
    } else {
      noteSetId = createId()
      await db.insert(noteSets).values({
        id: noteSetId,
        orgId,
        storageMode: staging?.storageMode ?? "remote",
        ingestBatchId: batchId,
        ...fields,
      })
    }
    await movePages(pageIds, noteSetId)
    // A later group of this batch with the same title is another arrangement
    // (groupPages kept them apart); keep the new set matchable for it.
    existing.push({ id: noteSetId, title: group.title, arrangers: group.arrangers })
    outcome.push({ noteSetId, kind: reviewReason ? "review" : "new" })
  }

  const unique = uniqueOutcome(outcome)
  const firstSet = unique[0]?.noteSetId ?? null

  // Earlier batches: whatever is still in their staging sets stays unsorted.
  for (const batch of earlier) {
    const left = await settleStagingSet(batch.stagingNoteSetId, firstSet)
    await db.update(ingestBatches).set({ unsortedPages: left }).where(eq(ingestBatches.id, batch.id))
  }

  if (stagingUsed || unsortedHere > 0) {
    await db.update(noteSets).set({ uploadingUntil: null }).where(eq(noteSets.id, stagingId))
  } else {
    // Every group went to an existing set: the staging set is empty now.
    await settleStagingSet(stagingId, firstSet)
  }

  await db
    .update(ingestBatches)
    .set({ outcome: unique, unsortedPages: unsortedHere })
    .where(eq(ingestBatches.id, batchId))
  // Every set this batch made, the reused staging set included, counts toward
  // a demo org's limit (lib/org-plan.ts). Pages added to an existing set don't.
  await recordNoteSetsCreated(orgId, unique.filter((o) => o.kind !== "added").length)

  pipelineLog("grouping", stagingId, "batch grouped", {
    batchId,
    documents: documents.length,
    groups: groups.length,
    added: unique.filter((o) => o.kind === "added").length,
    review: unique.filter((o) => o.kind === "review").length,
    unsorted: unsortedHere,
    earlierBatches: earlier.length,
    regrouped,
  })
  return unique.map((o) => o.noteSetId)
}

/** `id`: the new set's id, picked by the browser (lib/move-once.ts). */
export type PlaceTarget = { kind: "new"; id?: string } | { kind: "existing"; noteSetId: string }

/**
 * A person places a batch's unsorted pages: all of them, or those of one
 * uploaded file, into a new note set or one that exists (the per-file
 * buttons in the files view). The pages are then placed like any pick from
 * the staging area (`placeStagingPages`). Throws with a message the UI shows.
 */
export async function placeUnsortedPages(
  orgId: string,
  batchId: string,
  opts: { documentId?: string | null; target: PlaceTarget },
): Promise<{ noteSetId: string; moved: number }> {
  const batch = await db.query.ingestBatches.findFirst({
    where: and(
      eq(ingestBatches.id, batchId),
      eq(ingestBatches.orgId, orgId),
      eq(ingestBatches.status, "grouped"),
    ),
    columns: { stagingNoteSetId: true },
  })
  if (!batch) throw new Error("Fant ikke innleveringen")
  const rows = await db
    .select({ id: files.id })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, batch.stagingNoteSetId),
        opts.documentId ? eq(files.batchDocumentId, opts.documentId) : undefined,
      ),
    )
  if (rows.length === 0) throw new Error("Ingen usorterte sider igjen")
  return placeStagingPages(
    orgId,
    rows.map((r) => r.id),
    opts.target,
  )
}

/**
 * A person places pages from the staging area (docs/use-cases.md, UC-7):
 * any pick of unsorted pages, from one holder or several, into a new note
 * set or one that exists. A duplicate follows the page it duplicates. The
 * pages move, the set runs (or re-runs) Phase 2, each batch's outcome lists
 * the set, and each emptied holder is dropped. Throws with a message the UI
 * shows. Safe to ask for twice (lib/move-once.ts).
 */
export async function placeStagingPages(
  orgId: string,
  fileIds: string[],
  target: PlaceTarget,
): Promise<{ noteSetId: string; moved: number }> {
  const wanted = target.kind === "existing" ? target.noteSetId : target.id
  const placed = await moveOnce(
    () => moveOutOfStaging(orgId, fileIds, target),
    async () =>
      wanted !== undefined && (await pagesAreIn(orgId, fileIds, wanted))
        ? { noteSetId: wanted, moved: fileIds.length }
        : null,
  )
  // Lazy for the same reason note-set-merge.ts is careful here: the kick
  // module imports the ready-check, which imports this module.
  const { kickReadyCheck } = await import("@/lib/ingest-kick")
  kickReadyCheck(placed.noteSetId, orgId)
  return placed
}

async function moveOutOfStaging(
  orgId: string,
  fileIds: string[],
  target: PlaceTarget,
): Promise<{ noteSetId: string; moved: number }> {
  if (fileIds.length === 0) throw new Error("Velg minst én side")
  const holders = await db
    .select({
      batchId: ingestBatches.id,
      stagingId: ingestBatches.stagingNoteSetId,
      outcome: ingestBatches.outcome,
      storageMode: noteSets.storageMode,
    })
    .from(ingestBatches)
    .innerJoin(noteSets, eq(noteSets.id, ingestBatches.stagingNoteSetId))
    .where(
      and(
        eq(ingestBatches.orgId, orgId),
        eq(ingestBatches.status, "grouped"),
        gt(ingestBatches.unsortedPages, 0),
      ),
    )
  const holderById = new Map(holders.map((h) => [h.stagingId, h]))
  const rows =
    holders.length > 0
      ? await db
          .select({ id: files.id, noteSetId: files.noteSetId, duplicateOfId: files.duplicateOfId })
          .from(files)
          .where(inArray(files.noteSetId, [...holderById.keys()]))
      : []
  const picked = new Set(fileIds)
  if (rows.filter((r) => picked.has(r.id)).length !== picked.size) {
    throw new Error("Noen av sidene er ikke usorterte lenger")
  }
  const plan = planPageMove(rows, picked)
  const used = [...new Set(rows.filter((r) => plan.movedIds.includes(r.id)).map((r) => r.noteSetId))].flatMap(
    (id) => holderById.get(id) ?? [],
  )
  const storageModes = new Set(used.map((h) => h.storageMode))
  if (storageModes.size > 1) throw new Error("Sidene lagres på ulike måter. Plasser dem hver for seg.")
  const storageMode = used[0]?.storageMode ?? "remote"

  let noteSetId: string
  if (target.kind === "existing") {
    const existing = await db.query.noteSets.findFirst({
      where: and(
        eq(noteSets.id, target.noteSetId),
        eq(noteSets.orgId, orgId),
        notInArray(noteSets.id, stagingSetsNotYetNoteSets(orgId)),
      ),
      columns: { id: true, externalIngestStatus: true, storageMode: true },
    })
    if (!existing) throw new Error("Fant ikke notesettet")
    if (isSyncLocked(existing.externalIngestStatus)) throw new Error(SYNC_LOCKED_MESSAGE)
    if (existing.storageMode !== storageMode) throw new Error("Notesettene lagres på ulike måter")
    noteSetId = existing.id
  } else {
    // Loaded lazily: the plan check pulls in the auth layer, which the
    // pipeline that also imports this module has no reason to load.
    const { assertCanCreateNoteSet } = await import("@/lib/org-plan")
    await assertCanCreateNoteSet(orgId)
    noteSetId = browserId(target.id)
  }

  // Lazy: note-set-ready imports this module.
  const { stampPagesAdded } = await import("@/lib/note-set-ready")
  const holderIds = used.map((h) => h.stagingId)
  const leftIn = await db.transaction(async (tx) => {
    // Held until the end, so the same pages are not placed twice at once.
    const still = await tx
      .select({ id: files.id })
      .from(files)
      .where(and(inArray(files.id, plan.movedIds), inArray(files.noteSetId, holderIds)))
      .for("update")
    if (still.length !== plan.movedIds.length) throw new Error("Noen av sidene er ikke usorterte lenger")
    if (target.kind === "new") {
      await tx.insert(noteSets).values({ id: noteSetId, orgId, storageMode, ingestBatchId: used[0]?.batchId })
    }
    await movePages(plan.movedIds, noteSetId, tx)
    if (plan.unlinkIds.length > 0) {
      await tx
        .update(files)
        .set({ duplicateOfId: null, updatedAt: new Date() })
        .where(inArray(files.id, plan.unlinkIds))
    }
    await stampPagesAdded(noteSetId, new Date(), tx)
    const left = new Map<string, number>()
    for (const holder of used) {
      const outcome = parseOutcome(holder.outcome)
      const next = outcome.some((o) => o.noteSetId === noteSetId)
        ? outcome
        : [...outcome, { noteSetId, kind: target.kind === "new" ? ("new" as const) : ("added" as const) }]
      const pagesLeft = await settleStagingSet(holder.stagingId, noteSetId, tx)
      await tx
        .update(ingestBatches)
        .set({ outcome: next, unsortedPages: pagesLeft })
        .where(eq(ingestBatches.id, holder.batchId))
      left.set(holder.batchId, pagesLeft)
    }
    return left
  })
  if (target.kind === "new") await recordNoteSetsCreated(orgId, 1)
  for (const holder of used) {
    pipelineLog("grouping", holder.stagingId, "unsorted pages placed", {
      batchId: holder.batchId,
      noteSetId,
      left: leftIn.get(holder.batchId) ?? 0,
    })
  }
  return { noteSetId, moved: plan.movedIds.length }
}

/**
 * "Sorter på nytt" in the staging area: run the batch grouping again on the
 * picked unsorted pages, as if they had just been uploaded, so a page read
 * again ("Kjør OCR på nytt") or a group that only now reads as one song can
 * become a set without being placed by hand.
 *
 * The same `groupPages` decides, with the pages of each holder in their scan
 * order (pages a person moved here lie in no order, so they count as
 * `earlier`: evidence only). Each sure group becomes a new note set and runs
 * its analysis. A person started this, so pages never go into an existing
 * set unasked: a group whose title matches one becomes a set in "Trenger
 * tilsyn" with that set offered, as an upload from the home page does.
 * Unsure groups stay where they are. Pages ignored here are left out. Returns
 * the new sets.
 */
export async function resortStagingPages(orgId: string, fileIds: string[]): Promise<{ noteSetIds: string[]; sorted: number }> {
  if (fileIds.length === 0) return { noteSetIds: [], sorted: 0 }
  const holders = await db
    .select({
      batchId: ingestBatches.id,
      stagingId: ingestBatches.stagingNoteSetId,
      channel: ingestBatches.channel,
      outcome: ingestBatches.outcome,
      storageMode: noteSets.storageMode,
    })
    .from(ingestBatches)
    .innerJoin(noteSets, eq(noteSets.id, ingestBatches.stagingNoteSetId))
    .where(
      and(
        eq(ingestBatches.orgId, orgId),
        eq(ingestBatches.status, "grouped"),
        gt(ingestBatches.unsortedPages, 0),
      ),
    )
  const picked = new Set(fileIds)
  const evidence: DocumentEvidence[] = []
  const rowsOf = new Map<string, Array<{ id: string; duplicateOfId: string | null }>>()
  const holderOf = new Map<string, (typeof holders)[number]>()
  for (const holder of holders) {
    const docs = (await loadStagingEvidence(holder.stagingId, await loadDocuments(holder.batchId), true))
      .map((doc) => ({ ...doc, pages: doc.pages.filter((p) => picked.has(p.id)), earlier: holder.channel === "moved" }))
      .filter((doc) => doc.pages.length > 0)
    if (docs.length === 0) continue
    evidence.push(...docs)
    for (const page of docs.flatMap((d) => d.pages)) holderOf.set(page.id, holder)
    rowsOf.set(
      holder.stagingId,
      await db
        .select({ id: files.id, duplicateOfId: files.duplicateOfId })
        .from(files)
        .where(eq(files.noteSetId, holder.stagingId)),
    )
  }
  if (evidence.length === 0) return { noteSetIds: [], sorted: 0 }

  const { sets: existing } = await loadExistingSets(orgId, "")
  const pageById = new Map(evidence.flatMap((doc) => doc.pages).map((page) => [page.id, page]))
  const groups = separateEditions(groupPages(evidence), pageById, existing)
  const made: Array<{ noteSetId: string; kind: OutcomeEntry["kind"]; holders: Set<string> }> = []
  let sorted = 0
  for (const group of groups) {
    if (group.unsure !== null) continue
    const inGroup = group.pageIds.flatMap((id) => {
      const holder = holderOf.get(id)
      return holder ? [{ id, holder }] : []
    })
    const used = new Map(inGroup.map(({ holder }) => [holder.stagingId, holder]))
    // A set is stored one way; pages stored two ways stay to be placed by hand.
    if (new Set([...used.values()].map((h) => h.storageMode)).size !== 1) continue
    const first = [...used.values()][0]
    const match = matchExistingSet(group, existing)
    const review =
      match.kind === "none"
        ? null
        : match.kind === "match"
          ? { reason: "similar" as const, ids: [match.id] }
          : { reason: match.kind, ids: match.ids }
    const noteSetId = createId()
    const { assertCanCreateNoteSet } = await import("@/lib/org-plan")
    await assertCanCreateNoteSet(orgId)
    await db.insert(noteSets).values({
      id: noteSetId,
      orgId,
      storageMode: first.storageMode,
      ingestBatchId: first.batchId,
      ingestTitle: group.title,
      reviewReason: review?.reason ?? null,
      reviewCandidates: review?.ids ?? null,
    })
    await recordNoteSetsCreated(orgId, 1)
    for (const holder of used.values()) {
      const ids = new Set(inGroup.filter((p) => p.holder.stagingId === holder.stagingId).map((p) => p.id))
      const plan = planPageMove(rowsOf.get(holder.stagingId) ?? [], ids)
      await movePages(plan.movedIds, noteSetId)
      if (plan.unlinkIds.length > 0) {
        await db.update(files).set({ duplicateOfId: null, updatedAt: new Date() }).where(inArray(files.id, plan.unlinkIds))
      }
    }
    // A new title is matchable for a later group of the same pick.
    existing.push({ id: noteSetId, title: group.title, arrangers: group.arrangers })
    made.push({ noteSetId, kind: review ? "review" : "new", holders: new Set(used.keys()) })
    sorted += inGroup.length
  }

  for (const holder of holders) {
    const mine = made.filter((m) => m.holders.has(holder.stagingId))
    if (mine.length === 0) continue
    const outcome = parseOutcome(holder.outcome)
    const next = [...outcome, ...mine.map((m) => ({ noteSetId: m.noteSetId, kind: m.kind }))]
    const left = await settleStagingSet(holder.stagingId, mine[0].noteSetId)
    await db
      .update(ingestBatches)
      .set({ outcome: uniqueOutcome(next), unsortedPages: left })
      .where(eq(ingestBatches.id, holder.batchId))
    pipelineLog("grouping", holder.stagingId, "unsorted pages sorted again", {
      batchId: holder.batchId,
      sets: mine.length,
      left,
    })
  }

  const { kickReadyCheck } = await import("@/lib/ingest-kick")
  for (const { noteSetId } of made) kickReadyCheck(noteSetId, orgId)
  return { noteSetIds: made.map((m) => m.noteSetId), sorted }
}
