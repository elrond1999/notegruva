import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { getStorage } from "@/lib/storage"
import { drainQueue } from "@/lib/ingest-queue"
import { computeFanoutWidth, fanOutClaims, getFanoutUrl, maxFleet, warmWorkers } from "@/lib/ingest-fanout"
import { getFleetScaler } from "@/lib/fleet-scale"
import { ephemeralWorkerMode, getEphemeralFleet } from "@/lib/ephemeral-workers"
import { checkNoteSetReady } from "@/lib/note-set-ready"
import { logger } from "@/lib/log"
import { and, eq, sql } from "drizzle-orm"

const log = logger("ingest")

/**
 * Pre-warm the worker fleet while an upload is still in flight (prod only).
 * Called from the client's `uploading: true` heartbeat so workers are already
 * booted by the time pages land and the real kick fans out — no cold-start
 * window, no proxy "trouble reaching app". No-op in dev (in-process drain).
 */
export function warmFleet(): void {
  if (ephemeralWorkerMode()) {
    const fleet = getEphemeralFleet()
    if (fleet) {
      void fleet.poke({ warm: true }).catch(logEphemeralError)
      return
    }
    log.warn("on-demand OCR fleet is missing configuration")
  }
  const fanoutUrl = getFanoutUrl()
  if (!fanoutUrl) return
  // The API starts the fleet (lib/fleet-scale.ts); the warm pokes still go out,
  // because a poke is what keeps an idle worker up while the upload runs.
  void getFleetScaler()?.(maxFleet())
  warmWorkers(fanoutUrl)
}

/**
 * Server-side kick: gets a note set's pull queue drained without any browser
 * involvement. The upload route (`/api/ingest`) calls this the moment its
 * `pending` rows land, so processing is driven entirely server-to-server — the
 * client only *observes* progress (DB-status polling). The recovery re-kick
 * route (`/api/ingest/process`) also calls this as a thin fallback.
 *
 * Two modes, switched by `CLAIM_FANOUT_URL` (see lib/ingest-fanout.ts):
 * - **fanout (prod):** make N workers run. With `MACHINES_API_TOKEN` set, the
 *   kick starts stopped workers through the Fly Machines API (lib/fleet-scale.ts)
 *   and each finds the pages itself; otherwise, or when that call fails, it
 *   fires N fire-and-forget claims at the worker flycast service. The workers
 *   drain and the last one idle runs the ready-check.
 * - **local (dev):** single process, no proxy — drain in-process in the
 *   background (not awaited, so the caller's response returns immediately) and
 *   run the ready-check after. Single-flight per note set so repeated kicks
 *   (e.g. one per image in a multi-file upload) don't stack parallel drains;
 *   the one running drain loops claim→process until the queue is dry, picking
 *   up rows later kicks would have started a drain for.
 */

export type KickResult =
  | { mode: "fanout"; n: number; pending: number }
  | { mode: "local"; pending: number }
  | { mode: "idle"; pending: number }

/** Note sets with an in-process drain already running (dev single-flight). */
const activeLocalDrains = new Set<string>()

/** Files still owed work: queued, or claimed-but-not-yet-terminal. */
async function countQueued(noteSetId?: string): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(files)
    .where(
      and(noteSetId ? eq(files.noteSetId, noteSetId) : undefined, sql`${files.status} IN ('pending', 'processing')`),
    )
  return rows[0]?.count ?? 0
}

export async function kickProcessing(noteSetId: string, orgId: string): Promise<KickResult> {
  const pending = await countQueued(noteSetId)
  if (pending === 0) return { mode: "idle", pending }

  if (ephemeralWorkerMode()) {
    const fleet = getEphemeralFleet()
    if (fleet) {
      const currentTarget = async () => computeFanoutWidth(await countQueued())
      const n = await currentTarget()
      void fleet.ensureQueued(n, currentTarget).then((started) => {
        if (!started) {
          const url = getFanoutUrl()
          if (url) fanOutClaims(url, noteSetId, 1)
        }
      }).catch(logEphemeralError)
      return { mode: "fanout", n, pending }
    }
    log.warn("on-demand OCR fleet is missing configuration")
  }

  const fanoutUrl = getFanoutUrl()
  if (fanoutUrl) {
    // Fan-out workers derive the org from the note-set row they claim (see the
    // claim route), so the HTTP poke carries only the noteSetId.
    const n = computeFanoutWidth(pending)
    const ensureWorkers = getFleetScaler()
    if (ensureWorkers) {
      // Start stopped workers directly (lib/fleet-scale.ts); each finds the
      // queued pages itself. The claim burst stays the fallback when the API
      // call fails, so a bad token never leaves pages waiting for the sweep.
      void ensureWorkers(n).then((result) => {
        if (result.status === "failed" || (result.status === "started" && result.failed > 0)) {
          fanOutClaims(fanoutUrl, noteSetId, n)
        }
      })
    } else {
      fanOutClaims(fanoutUrl, noteSetId, n)
    }
    return { mode: "fanout", n, pending }
  }

  // Dev/single-process: drain in the background. Skip if one is already running
  // for this set — it will drain whatever this kick would have.
  if (!activeLocalDrains.has(noteSetId)) {
    activeLocalDrains.add(noteSetId)
    void runLocalDrain(noteSetId, orgId)
  }
  return { mode: "local", pending }
}

async function runLocalDrain(noteSetId: string, orgId: string): Promise<void> {
  try {
    const noteSet = await db.query.noteSets.findFirst({
      where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
      columns: { storageMode: true },
    })
    if (!noteSet) return
    const storage = getStorage(noteSet.storageMode)
    await drainQueue(noteSetId, storage)
    // Idempotent — only the drain that finds every file terminal starts Phase 2.
    checkNoteSetReady(noteSetId, orgId)
  } catch (err) {
    // Per-file errors are already terminal (status='failed'); the ready-check
    // excludes them. A drain-level failure is recoverable via the next kick —
    // reported as a warning, not an error, because the recovery path exists.
    log.warn("local drain failed", { noteSetId, error: err instanceof Error ? err.message : String(err) })
  } finally {
    activeLocalDrains.delete(noteSetId)
  }
}

/**
 * Re-run a note set's ready-check where Phase 2 belongs. In prod that is a
 * worker, not the small web machine: one claim poke finds nothing to drain and
 * runs the ready-check, exactly as the last drain of an upload would. Used
 * when an SFTP batch closes long after its pages were processed, so no drain
 * is left to trigger it. In dev it simply runs here.
 */
export function kickReadyCheck(noteSetId: string, orgId: string): void {
  if (ephemeralWorkerMode()) {
    const fleet = getEphemeralFleet()
    if (fleet) {
      void fleet.poke({ readyOnly: true, noteSetId }).catch(logEphemeralError)
      return
    }
    log.warn("on-demand OCR fleet is missing configuration")
  }
  const fanoutUrl = getFanoutUrl()
  if (fanoutUrl) {
    fanOutClaims(fanoutUrl, noteSetId, 1)
    return
  }
  checkNoteSetReady(noteSetId, orgId)
}

function logEphemeralError(error: unknown): void {
  log.warn("on-demand OCR worker request failed", { error: String(error) })
}
