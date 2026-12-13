/**
 * The stored bulk upload to Styreportalen (docs/spec.md, *Synchronization* →
 * *The stored bulk run*): "Last opp alle godkjente" on `/notesett`, or the
 * ticked sets from the selection bar.
 *
 * A bulk upload asks one question for many sets (one voice list, one entry
 * choice per set, sets with the same title in one entry), so its check is no
 * column of one set. It is one row per org in `external_bulk_syncs`
 * (`BulkSyncRun`, app/_components/bulk-sync-model.ts). The machine that runs
 * the sync queue takes the check (check-queue.ts; on Fly the `sync` machine,
 * never `web`) and writes what it found there. Nothing to choose:
 * the sets go to the sync queue at once. Else the run waits as `confirm`
 * until someone answers, on `/notesett` or in the header's activity pill, so
 * leaving the page loses nothing. Once the sets are queued the row is gone
 * and each set is followed by itself, like any other upload.
 */
import { randomUUID } from "node:crypto"
import { and, eq, inArray, sql } from "drizzle-orm"
import {
  bulkAnswer,
  bulkQueueItem,
  needsBulkAnswer,
  readBulkRun,
  type BulkSyncRun,
} from "@/app/_components/bulk-sync-model"
import type { EntryTargets, ProposedVoice, SetMatch } from "@/app/_components/external-sync"
import { CHECK_STALE_MS, CHECK_UNTAKEN_MS } from "@/app/_components/sync-check-model"
import type { SyncQueueItem } from "@/app/_components/sync-queue-model"
import { db } from "@/db/index"
import { externalBulkSyncs, noteSets } from "@/db/schema"
import { logger } from "@/lib/log"
import { checkBeforeSync } from "./sync-check"
import { kickSyncQueue, queueCheckedSyncs, type QueueRejection, waitedFrom } from "./sync-queue"
import type { SyncPages } from "./types"

const log = logger("external-voices")

type NoteSetRow = typeof noteSets.$inferSelect

/** The org's run as it stands now, or null. */
export async function readOrgBulkRun(orgId: string, now = Date.now()): Promise<BulkSyncRun | null> {
  const [row] = await db
    .select({ run: externalBulkSyncs.run })
    .from(externalBulkSyncs)
    .where(eq(externalBulkSyncs.orgId, orgId))
  return row ? readBulkRun(row.run, now) : null
}

/** The org's run as a row of the header's queue (`GET /api/activity`). */
export async function bulkQueueItems(orgId: string, now = Date.now()): Promise<SyncQueueItem[]> {
  const run = await readOrgBulkRun(orgId, now)
  return run ? [bulkQueueItem(run)] : []
}

/**
 * Start a run over `sets` (already checked to be the org's and uploadable,
 * in upload order) and return at once; the machine that runs the sync queue
 * takes its check (check-queue.ts).
 * Null when the org has a run that is still checking or waits for an answer:
 * that one is shown instead, so two questions never cover the same sets. A
 * run that failed, or whose check lost its machine, is replaced.
 */
export async function startBulkCheck(
  orgId: string,
  sets: NoteSetRow[],
  pages: SyncPages,
): Promise<BulkSyncRun | null> {
  const run: BulkSyncRun = {
    state: "checking",
    id: randomUUID(),
    startedAt: new Date().toISOString(),
    pages,
    sets: sets.map((s) => ({ id: s.id, title: s.title?.trim() || "Uten tittel" })),
  }
  // ISO times in UTC sort as text. The table is named in full: inside
  // ON CONFLICT a bare column is ambiguous with `excluded`.
  // Open as `readBulkRun` reads it: not taken and not lost yet, or taken and
  // not stale yet.
  const stale = new Date(Date.now() - CHECK_STALE_MS).toISOString()
  const lost = new Date(Date.now() - CHECK_UNTAKEN_MS).toISOString()
  const rows = await db
    .insert(externalBulkSyncs)
    .values({ orgId, run })
    .onConflictDoUpdate({
      target: externalBulkSyncs.orgId,
      set: { run, updatedAt: new Date() },
      setWhere: sql`NOT (
        "external_bulk_syncs"."run"->>'state' = 'confirm'
        OR (
          "external_bulk_syncs"."run"->>'state' = 'checking'
          AND (
            (
              "external_bulk_syncs"."run"->>'takenAt' IS NULL
              AND ${waitedFrom('"external_bulk_syncs"."run"')} > ${lost}
            )
            OR "external_bulk_syncs"."run"->>'takenAt' > ${stale}
          )
        )
      )`,
    })
    .returning({ orgId: externalBulkSyncs.orgId })
  if (rows.length === 0) return null
  // On Fly this wakes the sync machine; in dev the check runs in this
  // process. If no machine takes it, it reads as failed once it is lost
  // (`readBulkRun`).
  kickSyncQueue({ force: true })
  return run
}

/** Only this run, and only while it is in `state`. */
function ownedRun(orgId: string, runId: string, state: BulkSyncRun["state"]) {
  return and(
    eq(externalBulkSyncs.orgId, orgId),
    sql`${externalBulkSyncs.run}->>'id' = ${runId}`,
    sql`${externalBulkSyncs.run}->>'state' = ${state}`,
  )
}

/**
 * Take the run out of `state` and queue its sets, as one step: the row is
 * gone for everyone only once the sets are in the queue, so a page that sees
 * the run end finds its sets queued, and a second answer or a cancel that
 * comes in meanwhile waits and then finds no run. Null when the run was no
 * longer there to take (cancelled, answered, replaced).
 */
async function queueRun(
  orgId: string,
  runId: string,
  state: "checking" | "confirm",
  answer: (run: BulkSyncRun) => { keys: string[]; targets: EntryTargets; matches: SetMatch[]; voices: ProposedVoice[] },
): Promise<{ queued: string[]; rejected: QueueRejection[] } | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .delete(externalBulkSyncs)
      .where(ownedRun(orgId, runId, state))
      .returning({ run: externalBulkSyncs.run })
    // Read as of its start, so a stale `checking` still counts as this run's.
    const run = row ? readBulkRun(row.run, 0) : null
    if (!run) return null
    const { keys, targets, matches, voices } = answer(run)
    const { sets, createVoices } = bulkAnswer({ sets: run.sets, voices, matches }, keys, targets)
    // On other connections: these writes are in place before the row goes.
    return queueCheckedSyncs(orgId, sets, createVoices, run.pages)
  })
}

/** Run a stored bulk check to its end. Exported for the tests. */
export async function runBulkCheck(orgId: string, run: BulkSyncRun): Promise<void> {
  const base = { id: run.id, startedAt: run.startedAt, pages: run.pages, sets: run.sets }
  const end = (next: BulkSyncRun) =>
    db
      .update(externalBulkSyncs)
      .set({ run: next, updatedAt: new Date() })
      .where(ownedRun(orgId, run.id, "checking"))
  const fail = (code: string, message: string) =>
    end({ ...base, state: "failed", endedAt: new Date().toISOString(), error: { code, message } })

  try {
    const ids = run.sets.map((s) => s.id)
    const rows = await db.query.noteSets.findMany({
      where: and(inArray(noteSets.id, ids), eq(noteSets.orgId, orgId)),
    })
    // In the run's order: a set follows an earlier one with the same title.
    const byId = new Map(rows.map((r) => [r.id, r]))
    const sets = ids.flatMap((id) => byId.get(id) ?? [])
    const result = await checkBeforeSync({ orgId, sets, pages: run.pages })
    if (result.state === "expired") {
      await fail("SESSION_EXPIRED", "Styreportalen-pålogging mangler eller er utløpt")
      return
    }
    if (result.state !== "ok") {
      await fail("VOICE_CHECK_FAILED", `Kunne ikke lese Styreportalen: ${result.message}`)
      return
    }
    // Stored as JSON and read by the pages, which name these shapes themselves.
    const voices = result.missing as ProposedVoice[]
    const matches = result.matches as SetMatch[]
    if (needsBulkAnswer(voices, matches)) {
      await end({ ...base, state: "confirm", voices, matches })
      return
    }
    // Nothing to choose: every set gets a new entry, or follows its `sameAs`.
    await queueRun(orgId, run.id, "checking", () => ({ keys: [], targets: {}, matches, voices: [] }))
  } catch (err) {
    log.error("stored bulk check failed", err, { runId: run.id })
    await fail("UNKNOWN", err instanceof Error ? err.message : "Ukjent feil").catch(() => {})
  }
}

/**
 * The director's answer to a run that waits for one: create the voices in
 * `keys`, put each set in the entry `targets` names, and queue every set.
 * Null when the run no longer waits (answered or cancelled meanwhile).
 */
export async function answerBulkRun(
  orgId: string,
  runId: string,
  keys: string[],
  targets: EntryTargets,
): Promise<{ queued: string[]; rejected: QueueRejection[] } | null> {
  return queueRun(orgId, runId, "confirm", (run) => ({
    keys,
    targets,
    voices: run.state === "confirm" ? run.voices : [],
    matches: run.state === "confirm" ? run.matches : [],
  }))
}

/** Drop a run in any state: a running check writes nothing more, a question or a failure is gone. */
export async function cancelBulkRun(orgId: string, runId: string): Promise<void> {
  await db
    .delete(externalBulkSyncs)
    .where(and(eq(externalBulkSyncs.orgId, orgId), sql`${externalBulkSyncs.run}->>'id' = ${runId}`))
}
