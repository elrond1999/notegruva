// One-off: sort printer batches again, with the grouping code of this
// checkout. Written for the scans of 2026-11-16, which were sorted before
// "scan order counts inside one song only" (docs/spec.md, *Batch ingestion*)
// and left two note sets holding about eight songs each.
//
//   cd apps/web
//   pnpm --filter @notegruva/parser build && pnpm --filter @notegruva/core build   # the script reads their dist/
//   npx tsx --env-file=.env.local scripts/resort-batch.mts <batchId> [<batchId> ...]           # dry run
//   npx tsx --env-file=.env.local scripts/resort-batch.mts <batchId> [<batchId> ...] --write   # does it
//
// Give every batch of the scanning session, since pages of one batch can sit
// in a set another batch made. They are taken oldest first. For each batch:
//
// 1. Every page that came in with the batch (`files.batch_document_id`) goes
//    back into a new staging set, wherever it sits now, and the batch is
//    `closed` again: the state it had before it was sorted. The links between
//    a page and its older copies (`duplicate_of_id`) are cut, since they were
//    found inside the old sets; that includes a copy a person preferred
//    ("Foretrekk denne"), which nothing records apart from the link. What a
//    person set on a page (voice, category, ignored) stays on the page.
// 2. A note set the pages leave empty is deleted (it was made by the old
//    sorting), and taken out of every batch's outcome and every set's review
//    candidates. One that still holds other pages stays and is stamped for a
//    new analysis, and so is a set with a page that lost its link.
// 3. `groupBatch` sorts the batch, as production does when a batch closes:
//    new note sets, pages added to the one set with the same title, the rest
//    unsorted.
//
// The analysis of the new sets is not run here. Production's sweep (the SFTP
// gateway, every minute while there is ingest work, else every 30 minutes)
// starts it for sets of a batch sorted in the last 24 hours, once they have
// been still for two minutes. The batch keeps its `notified_at`, so no second
// email goes out.
//
// Refuses a batch that is not a sorted printer batch, a page that is still
// being processed, and a set that is being analyzed, is approved or is linked
// to the archive: those need a person. The dry run prints the same checks and
// the groups the new code makes of each batch on its own (the real run also
// feeds in older unsorted pages and adds to sets that already exist).
//
// `--write` first saves where every page sat, its duplicate link and the rows
// of the sets and batches it changes to a JSON file (the path is printed), so
// the old state can be put back by hand.

import { writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { groupPages, hasAnyCredit, runningTitles, type DocumentEvidence } from "@notegruva/core/pipeline"
import type { OcrLine } from "@notegruva/core/pipeline"
import { executeParseStage } from "@notegruva/core/pipeline/stages/parse-stage"
import { footerFingerprints, type Clef } from "@notegruva/parser"

const args = process.argv.slice(2)
const write = args.includes("--write")
const batchIds = args.filter((arg) => !arg.startsWith("--"))
if (batchIds.length === 0) {
  console.error("usage: resort-batch.mts <batchId> [<batchId> ...] [--write]")
  process.exit(1)
}

const { db } = await import("../src/db/index.js")
const { files, ingestBatchDocuments, ingestBatches, noteSets, stageRuns } = await import("../src/db/schema.js")
const { and, asc, eq, inArray, isNotNull, notInArray, sql } = await import("drizzle-orm")
const { groupBatch, parseOutcome } = await import("../src/lib/ingest-grouping.js")
const { STAGING_TITLES } = await import("../src/lib/ingest-batch.js")
const { stampPagesAdded } = await import("../src/lib/note-set-ready.js")
const { refundNoteSetCreated } = await import("../src/lib/org-usage.js")
const { createId } = await import("../src/lib/ids.js")
const { isSyncLocked } = await import("../src/lib/sync-lock.js")

/** Postgres takes a long `IN (...)` list, but not an unbounded one. */
const CHUNK = 500
function chunks<T>(items: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK))
  return out
}

const batches = await db
  .select()
  .from(ingestBatches)
  .where(inArray(ingestBatches.id, batchIds))
  .orderBy(asc(ingestBatches.createdAt))
const missing = batchIds.filter((id) => !batches.some((b) => b.id === id))
if (missing.length > 0) fail(`no such batch: ${missing.join(", ")}`)
const orgId = batches[0].orgId
if (batches.some((b) => b.orgId !== orgId)) fail("the batches belong to more than one organization")
for (const batch of batches) {
  if (batch.status !== "grouped") fail(`batch ${batch.id} is ${batch.status}, not sorted yet`)
  if (batch.channel !== "sftp") fail(`batch ${batch.id} came by ${batch.channel}: only printer batches are re-sorted`)
}

function fail(message: string): never {
  console.error(`resort-batch: ${message}`)
  process.exit(1)
}

type Batch = (typeof batches)[number]

/** The pages that came in with a batch, in scan order, wherever they sit now. */
async function loadPages(batch: Batch) {
  const documents = await db
    .select({ id: ingestBatchDocuments.id, name: ingestBatchDocuments.name })
    .from(ingestBatchDocuments)
    .where(eq(ingestBatchDocuments.batchId, batch.id))
    .orderBy(asc(ingestBatchDocuments.sortStart))
  const pages =
    documents.length === 0
      ? []
      : await db
          .select({
            id: files.id,
            noteSetId: files.noteSetId,
            documentId: files.batchDocumentId,
            status: files.status,
            duplicateOfId: files.duplicateOfId,
            voiceSource: files.assignedInstrumentSource,
            categorySource: files.pageCategorySource,
            ignoredSource: files.ignoredSource,
            approvedAt: files.pageApprovedAt,
          })
          .from(files)
          .where(inArray(files.batchDocumentId, documents.map((d) => d.id)))
          .orderBy(asc(files.sortOrder))
  return { documents, pages }
}

/** The note sets that hold pages of a batch now, with what must stop a re-sort. */
async function loadSets(setIds: string[]) {
  if (setIds.length === 0) return []
  const rows = await db.select().from(noteSets).where(inArray(noteSets.id, setIds))
  const counts = await db
    .select({ noteSetId: files.noteSetId, pages: sql<number>`count(*)::int` })
    .from(files)
    .where(inArray(files.noteSetId, setIds))
    .groupBy(files.noteSetId)
  // A staging set that is not a note set: it only holds a batch's unsorted pages.
  const holders = await db
    .select({ id: ingestBatches.stagingNoteSetId })
    .from(ingestBatches)
    .where(and(inArray(ingestBatches.stagingNoteSetId, setIds), sql`${ingestBatches.unsortedPages} > 0`))
  return rows.map((row) => ({
    row,
    pages: counts.find((c) => c.noteSetId === row.id)?.pages ?? 0,
    holder: holders.some((h) => h.id === row.id),
  }))
}

/** What stops this batch from being sorted again, in words. */
function blockers(
  pages: Awaited<ReturnType<typeof loadPages>>["pages"],
  sets: Awaited<ReturnType<typeof loadSets>>,
): string[] {
  const out: string[] = []
  const busy = pages.filter((p) => p.status === "pending" || p.status === "processing").length
  if (busy > 0) out.push(`${busy} pages are still being processed`)
  for (const { row, holder } of sets) {
    const name = `"${row.title ?? row.ingestTitle ?? "(no title)"}" (${row.id})`
    if (!holder && row.pipelineStatus !== "done" && row.pipelineStatus !== "failed") {
      out.push(`${name} is being analyzed (${row.pipelineStatus})`)
    }
    if (row.approvedAt) out.push(`${name} is approved`)
    if (row.externalId || isSyncLocked(row.externalIngestStatus)) out.push(`${name} is linked to the archive`)
  }
  return out
}

/** The groups today's code makes of a batch on its own, from its stored OCR. */
async function preview(
  batch: Batch,
  documents: Array<{ id: string }>,
  pages: Array<{ id: string; documentId: string | null }>,
) {
  const runs: Array<{ fileId: string | null; result: unknown }> = []
  for (const ids of chunks(pages.map((p) => p.id))) {
    runs.push(
      ...(await db
        .select({ fileId: stageRuns.fileId, result: stageRuns.result })
        .from(stageRuns)
        .where(and(eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done"), inArray(stageRuns.fileId, ids)))),
    )
  }
  type Extract = { ocrText?: string; lines?: OcrLine[]; rawLines?: OcrLine[]; pageHeight?: number; detectedClef?: Clef }
  const extracts = new Map(
    runs.flatMap((run) => (run.fileId && run.result ? [[run.fileId, run.result as Extract] as const] : [])),
  )
  const parsed = await executeParseStage({
    files: [...extracts].map(([fileId, r]) => ({
      fileId,
      ocrText: r.ocrText ?? "",
      lines: r.lines ?? [],
      rawLines: r.rawLines,
      pageHeight: r.pageHeight ?? 0,
      detectedClef: r.detectedClef,
    })),
  })
  const byFile = new Map(parsed.results.map((p) => [p.fileId, p.parseResult]))
  const evidence: DocumentEvidence[] = documents.map((doc) => ({
    id: doc.id,
    pages: pages
      .filter((page) => page.documentId === doc.id)
      .map((page) => {
        const p = byFile.get(page.id)
        const extract = extracts.get(page.id)
        return {
          id: page.id,
          title: p?.title ?? "",
          pageType: p?.pageType ?? null,
          arrangers: p?.credits.arrangers ?? [],
          credited: p ? hasAnyCredit(p.credits) : false,
          fingerprints: footerFingerprints(extract?.rawLines ?? [], extract?.pageHeight ?? 0),
          runningTitles: runningTitles(extract?.rawLines ?? [], extract?.pageHeight ?? 0),
        }
      }),
  }))
  return groupPages(evidence, { titleHint: batch.titleHint })
}

const setTitle = (row: { title: string | null; ingestTitle: string | null }) => row.title ?? row.ingestTitle ?? "(no title)"

// ── Plan: read only ───────────────────────────────────────────────────────
const plans = []
let blocked = false
for (const batch of batches) {
  const { documents, pages } = await loadPages(batch)
  const sets = await loadSets([...new Set(pages.map((p) => p.noteSetId))])
  const pageIds = new Set(pages.map((p) => p.id))
  // Pages of other batches that point at one of these as their newer copy.
  const inbound: Array<{ id: string; noteSetId: string; duplicateOfId: string | null }> = []
  for (const ids of chunks([...pageIds])) {
    inbound.push(
      ...(await db
        .select({ id: files.id, noteSetId: files.noteSetId, duplicateOfId: files.duplicateOfId })
        .from(files)
        .where(and(inArray(files.duplicateOfId, ids), notInArray(files.id, [...pageIds])))),
    )
  }
  plans.push({ batch, documents, pages, sets, inbound })
}
// How many pages leave each set when every batch given here is taken back.
const leaving = new Map<string, number>()
for (const { pages } of plans) {
  for (const page of pages) leaving.set(page.noteSetId, (leaving.get(page.noteSetId) ?? 0) + 1)
}
for (const { batch, documents, pages, sets, inbound } of plans) {
  const stops = blockers(pages, sets)
  blocked ||= stops.length > 0

  console.log(`\n== ${batch.id} (${batch.createdAt.toISOString().slice(0, 16)}): ${documents.length} files, ${pages.length} pages`)
  console.log("  the pages sit in:")
  for (const { row, pages: total, holder } of sets) {
    const mine = pages.filter((p) => p.noteSetId === row.id).length
    const after = total - (leaving.get(row.id) ?? 0)
    const fate = after === 0 ? "deleted, empty after" : `kept with ${after} other pages, analyzed again`
    console.log(`    ${String(mine).padStart(4)}  ${holder ? "unsorted pages" : `"${setTitle(row)}"`} (${row.id}): ${fate}`)
  }
  const kept = {
    voice: pages.filter((p) => p.voiceSource === "manual").length,
    category: pages.filter((p) => p.categorySource === "manual").length,
    ignored: pages.filter((p) => p.ignoredSource === "manual").length,
    approved: pages.filter((p) => p.approvedAt !== null).length,
  }
  console.log(
    `  duplicate links cut (also a copy a person preferred): ${pages.filter((p) => p.duplicateOfId !== null).length} of these pages, ` +
      `${inbound.length} pointing at them from pages of other batches`,
  )
  console.log(
    `  set by a person, kept on the page: voice ${kept.voice}, category ${kept.category}, ignored ${kept.ignored}, approved pages ${kept.approved}`,
  )
  for (const stop of stops) console.log(`  STOPS THE RE-SORT: ${stop}`)

  if (!write) {
    const groups = await preview(batch, documents, pages)
    console.log("  groups the code of this checkout makes of the batch alone:")
    for (const group of groups) {
      const what = group.unsure ? `unsorted (${group.titles.slice(0, 3).join(" | ")})` : JSON.stringify(group.title)
      console.log(`    ${String(group.pageIds.length).padStart(4)}  ${what}`)
    }
  }
}
if (blocked) fail("nothing was changed: see STOPS THE RE-SORT above")
if (!write) {
  console.log("\nDry run: nothing was changed. Add --write to sort these batches again.")
  process.exit(0)
}

// ── Write ─────────────────────────────────────────────────────────────────
const backupPath = path.join(tmpdir(), `resort-batch-${new Date().toISOString().replace(/[:.]/g, "-")}.json`)
writeFileSync(
  backupPath,
  JSON.stringify(
    plans.map(({ batch, pages, sets, inbound }) => ({
      batch,
      pages: pages.map(({ id, noteSetId, duplicateOfId }) => ({ id, noteSetId, duplicateOfId })),
      inbound,
      sets: sets.map((s) => s.row),
    })),
    null,
    1,
  ),
)
console.log(`\nThe state before the re-sort is saved in ${backupPath}`)

// How long a reset batch is safe from production's sweep, which sorts a
// batch that has been `closed` for two minutes (with the deployed code).
// Long enough for every batch here to be sorted below; if this script dies
// in between, the sweep sorts what is left after that.
const SWEEP_HEAD_START_MS = 10 * 60_000

// First every batch goes back to how it was before it was sorted, so pages
// that sit in another batch's set are home before anything is sorted.
const shrunk = new Set<string>()
const resets: Array<{ batch: Batch; deleted: string[] }> = []
for (const { batch, pages, sets, inbound } of plans) {
  const pageIds = pages.map((p) => p.id)
  if (pageIds.length === 0) {
    console.log(`\n== ${batch.id}: no pages, left as it is`)
    continue
  }
  const stagingId = createId()
  const storageMode =
    sets.find((s) => s.row.id === batch.stagingNoteSetId)?.row.storageMode ?? sets[0].row.storageMode

  const deleted = await db.transaction(async (tx) => {
    await tx.insert(noteSets).values({
      id: stagingId,
      orgId,
      title: STAGING_TITLES.sftp,
      storageMode,
      ingestBatchId: batch.id,
    })
    for (const ids of chunks(pageIds)) {
      // Cut the links first: a page of another batch may point at one of these.
      await tx.update(files).set({ duplicateOfId: null }).where(inArray(files.duplicateOfId, ids))
      await tx
        .update(files)
        .set({ noteSetId: stagingId, duplicateOfId: null, updatedAt: new Date() })
        .where(inArray(files.id, ids))
      await tx.update(stageRuns).set({ noteSetId: stagingId }).where(inArray(stageRuns.fileId, ids))
    }
    const gone: string[] = []
    for (const { row } of sets) {
      const [{ left }] = await tx
        .select({ left: sql<number>`count(*)::int` })
        .from(files)
        .where(eq(files.noteSetId, row.id))
      if (left > 0) {
        if (row.coverFileId && pageIds.includes(row.coverFileId)) {
          await tx.update(noteSets).set({ coverFileId: null }).where(eq(noteSets.id, row.id))
        }
        continue
      }
      // Empty now: it was made by the old sorting. Only its set-level stage
      // runs are left, the pages took theirs along.
      await tx.delete(stageRuns).where(eq(stageRuns.noteSetId, row.id))
      await tx.delete(noteSets).where(and(eq(noteSets.id, row.id), eq(noteSets.orgId, orgId)))
      gone.push(row.id)
    }
    // No set may offer one that is gone under "Hører til…".
    const asking = await tx
      .select({ id: noteSets.id, reviewCandidates: noteSets.reviewCandidates })
      .from(noteSets)
      .where(and(eq(noteSets.orgId, orgId), isNotNull(noteSets.reviewCandidates)))
    for (const set of asking) {
      const stored: unknown = set.reviewCandidates
      if (!Array.isArray(stored) || !stored.some((id) => gone.includes(String(id)))) continue
      const next = stored.filter((id) => !gone.includes(String(id)))
      await tx.update(noteSets).set({ reviewCandidates: next }).where(eq(noteSets.id, set.id))
    }
    // No batch may wait for, or list, a set that is gone.
    const others = await tx
      .select({ id: ingestBatches.id, outcome: ingestBatches.outcome })
      .from(ingestBatches)
      .where(and(eq(ingestBatches.orgId, orgId), isNotNull(ingestBatches.outcome)))
    for (const other of others) {
      const outcome = parseOutcome(other.outcome)
      const next = outcome.filter((entry) => !gone.includes(entry.noteSetId))
      if (next.length !== outcome.length) {
        await tx.update(ingestBatches).set({ outcome: next }).where(eq(ingestBatches.id, other.id))
      }
    }
    // As it was when the last file had landed and the quiet time had passed.
    await tx
      .update(ingestBatches)
      .set({
        stagingNoteSetId: stagingId,
        status: "closed",
        closedAt: new Date(Date.now() + SWEEP_HEAD_START_MS),
        groupedAt: null,
        outcome: [],
        unsortedPages: 0,
      })
      .where(eq(ingestBatches.id, batch.id))
    return gone
  })
  // A page of another batch that lost its link shows again: its set too.
  for (const id of [...sets.map((s) => s.row.id), ...inbound.map((page) => page.noteSetId)]) {
    if (deleted.includes(id)) shrunk.delete(id)
    else shrunk.add(id)
  }
  // The deleted sets were counted toward a demo org's limit when they were
  // made, and `groupBatch` counts the ones it makes now.
  const previous = parseOutcome(batch.outcome)
  for (const id of deleted) {
    if (previous.some((entry) => entry.noteSetId === id && entry.kind !== "added")) await refundNoteSetCreated(orgId)
  }
  resets.push({ batch, deleted })
}

// Then each batch is sorted, oldest first, as production does when a batch
// closes: the unsorted pages an older batch leaves are tried with the next.
for (const { batch, deleted } of resets) {
  const made = await groupBatch(batch.id, orgId)
  if (made === null) fail(`batch ${batch.id} was sorted by someone else in the meantime: check it under Filer`)
  // The head start has done its job: the batch closed when it did.
  await db.update(ingestBatches).set({ closedAt: batch.closedAt }).where(eq(ingestBatches.id, batch.id))
  const [after] = await db
    .select({ outcome: ingestBatches.outcome, unsortedPages: ingestBatches.unsortedPages })
    .from(ingestBatches)
    .where(eq(ingestBatches.id, batch.id))
  const outcome = parseOutcome(after.outcome)
  // A set that was there already runs its analysis again with the new pages.
  for (const entry of outcome) if (entry.kind === "added") await stampPagesAdded(entry.noteSetId)

  console.log(`\n== ${batch.id}: ${deleted.length} old sets deleted, sorted again`)
  for (const entry of outcome) {
    const [set] = await db
      .select({ title: noteSets.title, ingestTitle: noteSets.ingestTitle })
      .from(noteSets)
      .where(eq(noteSets.id, entry.noteSetId))
    const [{ pages }] = await db
      .select({ pages: sql<number>`count(*)::int` })
      .from(files)
      .where(eq(files.noteSetId, entry.noteSetId))
    console.log(`    ${String(pages).padStart(4)}  ${entry.kind.padEnd(6)} "${set ? setTitle(set) : "?"}" (${entry.noteSetId})`)
  }
  console.log(`    ${String(after.unsortedPages).padStart(4)}  unsorted`)
}

// Sets that lost pages but still hold others: analyzed again.
const remaining =
  shrunk.size === 0
    ? []
    : await db
        .select({ id: noteSets.id, title: noteSets.title, ingestTitle: noteSets.ingestTitle })
        .from(noteSets)
        .where(inArray(noteSets.id, [...shrunk]))
for (const set of remaining) {
  await stampPagesAdded(set.id)
  console.log(
    `\n"${setTitle(set)}" (${set.id}) lost pages or duplicate links and keeps others. ` +
      `If it still shows as processing in ten minutes, press "Kjør på nytt → Analyse" on it.`,
  )
}

console.log("\nDone. Production starts the analysis of the new sets within a few minutes (up to 30 when it was idle).")
process.exit(0)
