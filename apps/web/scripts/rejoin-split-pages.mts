// Put pages back together that the multi-voice splitter cut in two by
// mistake (docs/spec.md, *Multi-voice page splitting*). Up to 2026-12-03 the
// splitter took a cue label or the next tune of a medley for a second part:
// all 44 pages production had cut were false cuts, and the lower half sat
// under the wrong instrument, or under none.
//
// A cut page is stored as "<name> (del 1)", "<name> (del 2)" ... in one set.
// Each slice's `raw` blob is its cut of the cleaned page, untrimmed, so
// stacking them gives the page back exactly. Per page the script:
//
// 1. stores the stacked image as the `raw` blob of the first slice and drops
//    " (del 1)" from its name,
// 2. removes the rows of the other slices (their stage runs with them; their
//    blobs stay in storage), and points what named them (duplicates, the
//    set's cover) at the first slice,
// 3. queues the first slice to be read again from `raw` (`queuePagesForRerun`,
//    what "Kjør på nytt → OCR + Analyse" does) and resets the set's analysis
//    (`resetNoteSetAnalysis`; labels a person set stay).
//
// Nothing is read or analyzed on this machine. The recovery sweep
// (`sweepUnfinished`, lib/ingest-recovery.ts) finds the waiting pages and
// starts a worker; the worker that reads the last page starts the set's
// analysis. The sweep runs each minute while there is ingest work, but when
// the system is idle the SFTP gateway ticks every 30 minutes
// (`SWEEP_IDLE_SECONDS`), so the first set can wait that long (20 minutes
// and counting on 2026-12-04). "Kjør på nytt → OCR + Analyse" on the set's
// page starts it at once.
//
// A page is left alone when its slices are not all in one set, not all read
// (`done`), one is ignored by a person, or a slice that would be removed
// carries a label a person set (a lower half someone made the set's
// overview): someone has handled it. A set is left alone when it is approved
// or known to the external archive (any sync status but `idle`), a holder of
// unsorted pages, or has pages in work. `--include-approved` lifts the first:
// the sign-off stays (no page is added), but the archive keeps the old pages
// until the set is synced again.
//
//   cd apps/web
//   npx tsx --env-file=.env.local scripts/rejoin-split-pages.mts <noteSetId> [...]          # dry run
//   npx tsx --env-file=.env.local scripts/rejoin-split-pages.mts --all                      # dry run, every set
//   npx tsx --env-file=.env.local scripts/rejoin-split-pages.mts <noteSetId> [...] --write  # does it
//   ... --include-approved                                                                 # also approved and synced sets

import sharp from "sharp"
import { getStorage } from "../src/lib/storage/index.js"

const args = process.argv.slice(2)
const write = args.includes("--write")
const all = args.includes("--all")
const includeApproved = args.includes("--include-approved")
const ids = args.filter((arg) => !arg.startsWith("--"))
if (ids.length === 0 && !all) {
  console.error("usage: rejoin-split-pages.mts <noteSetId> [...] | --all [--include-approved] [--write]")
  process.exit(1)
}

const { db } = await import("../src/db/index.js")
const { files, ingestBatches, noteSets, stageRuns } = await import("../src/db/schema.js")
const { and, eq, inArray, like } = await import("drizzle-orm")
const { parseOutcome } = await import("../src/lib/ingest-grouping.js")
const { resetNoteSetAnalysis } = await import("../src/lib/note-set-ready.js")
const { queuePagesForRerun } = await import("../src/lib/rerun-pages.js")
const { isSyncLocked } = await import("../src/lib/sync-lock.js")

const SLICE_NAME = /^(.*) \(del (\d+)\)$/

const slices = await db
  .select({
    id: files.id,
    noteSetId: files.noteSetId,
    originalName: files.originalName,
    sortOrder: files.sortOrder,
    status: files.status,
    ignoredAt: files.ignoredAt,
    ignoredSource: files.ignoredSource,
    rawBlobUrl: files.rawBlobUrl,
    batchDocumentId: files.batchDocumentId,
    pageCategory: files.pageCategory,
    pageCategorySource: files.pageCategorySource,
    assignedInstrument: files.assignedInstrument,
    assignedInstrumentSource: files.assignedInstrumentSource,
  })
  .from(files)
  .where(like(files.originalName, "% (del %)"))
type Slice = (typeof slices)[number]

// One page: the slices of one uploaded file (or of one name, for a page with
// no batch document) that share the name before " (del N)".
const pages = new Map<string, Array<Slice & { part: number }>>()
for (const slice of slices) {
  const match = SLICE_NAME.exec(slice.originalName)
  if (!match) continue
  const key = `${slice.batchDocumentId ?? slice.noteSetId}|${match[1]}`
  pages.set(key, [...(pages.get(key) ?? []), { ...slice, part: Number(match[2]) }])
}

const setIds = [...new Set(slices.map((s) => s.noteSetId))].filter((id) => all || ids.includes(id))
for (const id of ids) if (!setIds.includes(id)) console.log(`${id}: no cut page in this set`)
if (setIds.length === 0) process.exit(0)

const sets = await db
  .select({
    id: noteSets.id,
    title: noteSets.title,
    storageMode: noteSets.storageMode,
    approvedAt: noteSets.approvedAt,
    externalIngestStatus: noteSets.externalIngestStatus,
    coverFileId: noteSets.coverFileId,
  })
  .from(noteSets)
  .where(inArray(noteSets.id, setIds))
// A batch's staging set that holds its unsorted pages is no note set. One
// that grouping made into the batch's first note set (it is in the batch's
// outcome) is a set like any other. Its analysis is started by the worker
// that reads the last page; if that poke is lost, only the button on the
// set's page starts it (`sweepUnfinished` leaves staging sets alone).
const stagingIds = new Set(
  (
    await db
      .select({ id: ingestBatches.stagingNoteSetId, outcome: ingestBatches.outcome })
      .from(ingestBatches)
      .where(inArray(ingestBatches.stagingNoteSetId, setIds))
  )
    .filter((b) => !parseOutcome(b.outcome).some((o) => o.noteSetId === b.id))
    .map((b) => b.id),
)

const label = (s: Slice) => {
  const voice = s.assignedInstrument as { name?: string; voice?: number } | null
  const text = voice?.name ? `${voice.name} ${voice.voice ?? ""}`.trim() : (s.pageCategory ?? "-")
  const manual = s.assignedInstrumentSource === "manual" || s.pageCategorySource === "manual"
  return `${text}${manual ? " (set by hand)" : ""}`
}

let joined = 0
let skipped = 0
for (const set of sets) {
  const name = `${set.id} ${set.title ?? "(no title)"}`
  const [busy] = await db
    .select({ id: files.id })
    .from(files)
    .where(and(eq(files.noteSetId, set.id), inArray(files.status, ["pending", "processing"])))
    .limit(1)
  const setReason = stagingIds.has(set.id)
    ? "holds unsorted pages, it is no note set"
    : isSyncLocked(set.externalIngestStatus)
      ? "being sent to the external archive now"
      : (set.approvedAt || set.externalIngestStatus !== "idle") && !includeApproved
        ? `approved or known to the external archive (sync status ${set.externalIngestStatus}); --include-approved to repair it anyway`
        : busy
          ? "has pages in work"
          : null

  const mine = [...pages.values()]
    .filter((parts) => parts.some((p) => p.noteSetId === set.id))
    .map((parts) => parts.sort((a, b) => a.part - b.part))
  console.log(`\n${name}${setReason ? `: skipped, ${setReason}` : ""}`)

  const toRejoin: Array<Array<Slice & { part: number }>> = []
  for (const parts of mine) {
    const page = parts[0].originalName.replace(SLICE_NAME, "$1").slice(-40)
    const reason = setReason
      ? "set skipped"
      : parts.some((p) => p.noteSetId !== set.id)
        ? "its slices are in different sets"
        : parts.length < 2 || parts.some((p, i) => p.part !== i + 1)
          ? `slices ${parts.map((p) => p.part).join(", ")}: not a full page`
          : parts.some((p) => p.status !== "done" || !p.rawBlobUrl)
            ? "a slice is not read yet"
            : parts.some((p) => p.ignoredAt && p.ignoredSource === "manual")
              ? "a slice is ignored by a person"
              : parts.slice(1).some((p) => p.assignedInstrumentSource === "manual" || p.pageCategorySource === "manual")
                ? "a lower slice has a label set by a person"
                : null
    console.log(`  ${reason ? "skip" : "join"}  ${page.padEnd(40)} ${parts.map(label).join(" / ")}${reason ? `  [${reason}]` : ""}`)
    if (reason) skipped++
    else toRejoin.push(parts)
  }
  joined += toRejoin.length
  if (!write || toRejoin.length === 0) continue

  const storage = getStorage(set.storageMode)
  const firstIds: string[] = []
  for (const parts of toRejoin) {
    const [first, ...rest] = parts
    const buffers = await Promise.all(parts.map((p) => storage.read(p.id, "raw")))
    const metas = await Promise.all(buffers.map((b) => sharp(b).metadata()))
    const width = Math.max(...metas.map((m) => m.width ?? 0))
    let top = 0
    const layers = buffers.map((input, i) => {
      const layer = { input, top, left: 0 }
      top += metas[i].height ?? 0
      return layer
    })
    const page = await sharp({ create: { width, height: top, channels: 3, background: "#ffffff" } })
      .composite(layers)
      .png()
      .toBuffer()

    const rawBlobUrl = await storage.upload(first.id, "raw", page)
    const restIds = rest.map((p) => p.id)
    await db.transaction(async (tx) => {
      await tx
        .update(files)
        .set({
          rawBlobUrl,
          fileSize: page.length,
          originalName: first.originalName.replace(SLICE_NAME, "$1"),
          updatedAt: new Date(),
        })
        .where(eq(files.id, first.id))
      await tx.update(files).set({ duplicateOfId: first.id }).where(inArray(files.duplicateOfId, restIds))
      if (set.coverFileId && restIds.includes(set.coverFileId)) {
        await tx.update(noteSets).set({ coverFileId: first.id }).where(eq(noteSets.id, set.id))
      }
      await tx.delete(stageRuns).where(inArray(stageRuns.fileId, restIds))
      await tx.delete(files).where(inArray(files.id, restIds))
    })
    firstIds.push(first.id)
  }

  // As the reextract route does: pages into the queue first, so a ready-check
  // that runs meanwhile sees pages waiting and starts no analysis on the old
  // readings; then the set's analysis is reset.
  await db
    .update(noteSets)
    .set({ pipelineStatus: "file_processing", updatedAt: new Date() })
    .where(eq(noteSets.id, set.id))
  const queued = await queuePagesForRerun(set.id, firstIds, "raw")
  await resetNoteSetAnalysis(set.id)
  console.log(`  -> ${firstIds.length} page(s) joined, ${queued.length} queued to be read again`)
}

console.log(
  `\n${write ? "Joined" : "Dry run: would join"} ${joined} page(s), ${skipped} left alone.` +
    (write ? " The recovery sweep starts the reading: within minutes when the system is busy, up to 30 when idle." : " Add --write to do it."),
)
process.exit(0)
