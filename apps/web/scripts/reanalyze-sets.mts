// Start a new analysis of note sets from a script, as "Kjør på nytt → Analyse"
// does, without running it on this machine.
//
//   cd apps/web
//   npx tsx --env-file=.env.local scripts/reanalyze-sets.mts <noteSetId> [...]           # dry run
//   npx tsx --env-file=.env.local scripts/reanalyze-sets.mts <noteSetId> [...] --write   # does it
//
// Resets each set the way `rerunNoteSetPipeline` (lib/reprocess.ts) does: the
// abort flag, `resetNoteSetAnalysis` (manual labels stay), status
// `file_processing`. It does not call `kickReadyCheck`: a local process cannot
// reach the workers, and without `CLAIM_FANOUT_URL` in .env.local the kick
// would run the whole analysis here, against production. Production's sweep
// (`sweepBatches`, lib/ingest-batch.ts) starts it on a worker instead, two
// minutes after the reset at the earliest and within about 30 when idle. The
// sweep only looks at the sets of a batch sorted in the last 24 hours, so the
// script refuses any other set (press the button on its page), and also a set
// that is approved, being sent to the archive, or still has pages in work.
// Written 2026-11-17 for the sets of the 2026-11-16 printer scans after the
// stored header text was rebuilt (backfill-header-lines.mts).
//
// `--any-batch` lifts the 24-hour rule. The reset deletes the set's note-set
// stage runs and stamps its pages, which is exactly a "lost poke" to the
// recovery sweep (`sweepUnfinished`, lib/ingest-recovery.ts): a set in
// `file_processing` with every page finished and no note-set run. That sweep
// looks at any note set, not only a recent batch's, and starts the analysis
// on a worker two minutes after the reset. It only sees a set that has an
// automatic page, since a page labelled by hand is not stamped; the script
// refuses a set without one, and a set that is its batch's staging set,
// which that sweep skips. The sweep started about one set a minute.

const args = process.argv.slice(2)
const write = args.includes("--write")
const anyBatch = args.includes("--any-batch")
const ids = args.filter((arg) => !arg.startsWith("--"))
if (ids.length === 0) {
  console.error("usage: reanalyze-sets.mts <noteSetId> [...] [--write]")
  process.exit(1)
}

const { db } = await import("../src/db/index.js")
const { files, ingestBatches, noteSets } = await import("../src/db/schema.js")
const { and, eq, gt, inArray, sql } = await import("drizzle-orm")
const { parseOutcome } = await import("../src/lib/ingest-grouping.js")
const { resetNoteSetAnalysis } = await import("../src/lib/note-set-ready.js")
const { abortPipelineRun } = await import("../src/lib/pipeline-log.js")
const { isSyncLocked } = await import("../src/lib/sync-lock.js")

/** The sweep's lookback (`SWEEP_LOOKBACK_MS` in lib/ingest-batch.ts). */
const SWEEP_LOOKBACK_MS = 24 * 60 * 60_000
/** Margin so a batch that leaves the window before the sweep comes is refused. */
const MARGIN_MS = 45 * 60_000

const recent = await db
  .select({ id: ingestBatches.id, groupedAt: ingestBatches.groupedAt, outcome: ingestBatches.outcome })
  .from(ingestBatches)
  .where(
    and(
      eq(ingestBatches.status, "grouped"),
      gt(ingestBatches.groupedAt, new Date(Date.now() - SWEEP_LOOKBACK_MS + MARGIN_MS)),
    ),
  )
const batchOf = new Map(recent.flatMap((b) => parseOutcome(b.outcome).map((o) => [o.noteSetId, b.id] as const)))

const sets = await db
  .select({
    id: noteSets.id,
    orgId: noteSets.orgId,
    title: noteSets.title,
    pipelineStatus: noteSets.pipelineStatus,
    approvedAt: noteSets.approvedAt,
    externalIngestStatus: noteSets.externalIngestStatus,
  })
  .from(noteSets)
  .where(inArray(noteSets.id, ids))

// A batch's staging set is left to the batch sweep (`sweepUnfinished` skips
// it). On 2026-11-21 four such sets were reset with --any-batch and sat in
// `file_processing` until someone pressed the button.
const stagingIds = new Set(
  (
    await db
      .select({ id: ingestBatches.stagingNoteSetId })
      .from(ingestBatches)
      .where(inArray(ingestBatches.stagingNoteSetId, ids))
  ).map((b) => b.id),
)

const ready: typeof sets = []
for (const id of ids) {
  const set = sets.find((s) => s.id === id)
  if (!set) {
    console.log(`${id}: not found`)
    continue
  }
  const [{ busyPages }] = await db
    .select({ busyPages: sql<number>`count(*)::int` })
    .from(files)
    .where(and(eq(files.noteSetId, id), inArray(files.status, ["pending", "processing"])))
  const [{ autoPages }] = await db
    .select({ autoPages: sql<number>`count(*)::int` })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, id),
        eq(files.status, "done"),
        sql`(${files.pageCategorySource} IS NULL OR ${files.pageCategorySource} = 'auto')`,
      ),
    )
  const reason = !batchOf.has(id) && !anyBatch
    ? "not in a batch sorted in the last 24 hours: the batch sweep would not pick it up (--any-batch leaves it to the recovery sweep)"
    : anyBatch && !batchOf.has(id) && stagingIds.has(id)
      ? "the staging set of its batch (a one-song batch keeps it as the note set): the recovery sweep skips those, press \"Kjør på nytt → Analyse\""
      : anyBatch && autoPages === 0
        ? "no finished page with an automatic label: the reset would stamp nothing, and the recovery sweep would not see it"
      : set.approvedAt
      ? "approved"
      : isSyncLocked(set.externalIngestStatus)
        ? "being sent to the archive"
        : busyPages > 0
          ? `${busyPages} pages still in work`
          : set.pipelineStatus !== "done" && set.pipelineStatus !== "failed"
            ? `already ${set.pipelineStatus}`
            : null
  console.log(`${id} "${set.title ?? ""}": ${reason ? `refused, ${reason}` : `ready (batch ${batchOf.get(id) ?? "older than 24 hours"})`}`)
  if (!reason) ready.push(set)
}

if (!write) {
  console.log("\nDry run: nothing changed. Add --write to reset these sets for a new analysis.")
  process.exit(0)
}

for (const set of ready) {
  await abortPipelineRun(set.id, set.orgId)
  await resetNoteSetAnalysis(set.id)
  await db
    .update(noteSets)
    .set({ pipelineStatus: "file_processing", updatedAt: new Date() })
    .where(and(eq(noteSets.id, set.id), eq(noteSets.orgId, set.orgId)))
}
console.log(`\nReset ${ready.length} sets. Production's sweep starts their analysis within a few minutes (up to 30 when idle).`)
process.exit(0)
