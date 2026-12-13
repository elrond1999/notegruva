/**
 * The checks before an upload, taken by the machine that runs the sync queue
 * (docs/spec/external-sync.md, *The stored check* and *The stored bulk run*).
 *
 * The page's request only stores a check as `checking` and kicks the queue.
 * On Fly the kick wakes the `sync` machine, which takes open checks here, one
 * at a time, before any upload: a person waits for the answer. A check is
 * taken by stamping `takenAt` on it, conditional on it having none, so two
 * drains never run the same one. From then on the check has 3 minutes
 * (`CHECK_STALE_MS`) before the pages read it as stopped; a check nobody
 * takes reads as stopped after `CHECK_UNTAKEN_MS`, and is not taken after
 * that either.
 *
 * Kept apart from sync-queue.ts, which loads it only when it drains: the
 * checks import the queue to queue what they found.
 */
import { sql } from "drizzle-orm"
import { readBulkRun } from "@/app/_components/bulk-sync-model"
import { CHECK_UNTAKEN_MS, readSyncCheck } from "@/app/_components/sync-check-model"
import { db, rowsOf } from "@/db/index"
import { logger } from "@/lib/log"
import { runBulkCheck } from "./bulk-sync"
import { runSyncCheck } from "./sync-check"

const log = logger("external-voices")

/** ISO time `ms` ago. ISO times in UTC sort as text, as the stored ones are compared. */
function isoAgo(ms: number, now: number): string {
  return new Date(now - ms).toISOString()
}

type TakenCheck =
  | { kind: "set"; orgId: string; noteSetId: string; stored: unknown }
  | { kind: "bulk"; orgId: string; stored: unknown }

/** Take the oldest open single-set check, or null. */
async function takeSetCheck(now: number): Promise<TakenCheck | null> {
  const takenAt = new Date(now).toISOString()
  const untaken = isoAgo(CHECK_UNTAKEN_MS, now)
  const result = await db.execute(sql`
    UPDATE note_sets
    SET external_sync_check = external_sync_check || jsonb_build_object('takenAt', ${takenAt}::text)
    WHERE id = (
      SELECT id FROM note_sets
      WHERE external_sync_check->>'state' = 'checking'
        AND external_sync_check->>'takenAt' IS NULL
        AND external_sync_check->>'startedAt' > ${untaken}
      ORDER BY external_sync_check->>'startedAt' ASC
      LIMIT 1
    )
      AND external_sync_check->>'state' = 'checking'
      AND external_sync_check->>'takenAt' IS NULL
    RETURNING id, org_id, external_sync_check`)
  const row = rowsOf<{ id: string; org_id: string; external_sync_check: unknown }>(result)[0]
  return row ? { kind: "set", orgId: row.org_id, noteSetId: row.id, stored: row.external_sync_check } : null
}

/** Take the oldest open bulk run, or null. */
async function takeBulkRun(now: number): Promise<TakenCheck | null> {
  const takenAt = new Date(now).toISOString()
  const untaken = isoAgo(CHECK_UNTAKEN_MS, now)
  const result = await db.execute(sql`
    UPDATE external_bulk_syncs
    SET run = run || jsonb_build_object('takenAt', ${takenAt}::text), updated_at = now()
    WHERE org_id = (
      SELECT org_id FROM external_bulk_syncs
      WHERE run->>'state' = 'checking'
        AND run->>'takenAt' IS NULL
        AND run->>'startedAt' > ${untaken}
      ORDER BY run->>'startedAt' ASC
      LIMIT 1
    )
      AND run->>'state' = 'checking'
      AND run->>'takenAt' IS NULL
    RETURNING org_id, run`)
  const row = rowsOf<{ org_id: string; run: unknown }>(result)[0]
  return row ? { kind: "bulk", orgId: row.org_id, stored: row.run } : null
}

/** Take the next open check, single sets first (each is one director's click), or null. Exported for the tests. */
export async function takeNextCheck(now = Date.now()): Promise<TakenCheck | null> {
  return (await takeSetCheck(now)) ?? (await takeBulkRun(now))
}

/** Run one taken check to its end. Its own failures are stored on the check. */
async function runTaken(taken: TakenCheck, now: number): Promise<void> {
  if (taken.kind === "set") {
    const check = readSyncCheck(taken.stored, now)
    if (check?.state !== "checking") return
    await runSyncCheck(taken.orgId, taken.noteSetId, check)
    return
  }
  const run = readBulkRun(taken.stored, now)
  if (run?.state !== "checking") return
  await runBulkCheck(taken.orgId, run)
}

/** Run open checks until none is left. One drain per process (sync-queue.ts). */
export async function drainChecks(): Promise<void> {
  for (;;) {
    const now = Date.now()
    const taken = await takeNextCheck(now)
    if (!taken) return
    await runTaken(taken, now).catch((err: unknown) =>
      log.error("stored check failed", err, { orgId: taken.orgId }),
    )
  }
}
