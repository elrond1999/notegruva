import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { getStorage } from "@/lib/storage"
import { drainQueue } from "@/lib/ingest-queue"
import { computeFanoutWidth, fanOutClaims, getFanoutUrl, maxFleet, pokeClaim, warmWorkers } from "@/lib/ingest-fanout"
import { getFleetScaler } from "@/lib/fleet-scale"
import { ephemeralWorkerMode, getEphemeralFleet } from "@/lib/ephemeral-workers"
import { checkNoteSetReady } from "@/lib/note-set-ready"
import { wakeForReadyCheck } from "@/lib/ready-check-wake"
import { findWaitingSets, WAITING_SET_MS } from "@/lib/waiting-sets"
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
 * worker, not the small web machine: make sure one runs and poke it
 * (lib/ready-check-wake.ts). The poke finds nothing to drain and runs the
 * ready-check, exactly as the last drain of an upload would. In dev it simply
 * runs here. Returns at once either way.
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
    void wakeForReadyCheck(noteSetId, {
      ensureWorkers: getFleetScaler(),
      poke: (id) => pokeClaim(fanoutUrl, id),
    })
    return
  }
  checkNoteSetReady(noteSetId, orgId)
}

function logEphemeralError(error: unknown): void {
  log.warn("on-demand OCR worker request failed", { error: String(error) })
}

/**
 * A set that no worker took by now needs a poke: they are all busy reading
 * pages, or none started. A worker that had to boot (8 s) has looked twice.
 */
const NOT_TAKEN_MS = 30_000

/** Sets a look is planned for (`analyzeWhenStill`). A new move plans it anew. */
const plannedLooks = new Map<string, ReturnType<typeof setTimeout>>()

/**
 * Have sets analyzed once they have been still for a few seconds, for a change
 * that often comes several times in a row (a page move). They must wait for
 * their analysis already (`queueAnalysis`, lib/note-set-ready.ts).
 *
 * No poke, which would start the analysis at once: this only makes sure that a
 * worker runs. It finds the sets by itself (lib/waiting-sets.ts), so a row of
 * moves gives one analysis per set. In dev the ready-check runs here, just as
 * late. Returns at once either way.
 */
export function analyzeWhenStill(noteSetIds: string[], orgId: string): void {
  if (noteSetIds.length === 0) return
  if (!ephemeralWorkerMode() && !getFanoutUrl()) {
    for (const id of noteSetIds) checkNoteSetReady(id, orgId, WAITING_SET_MS)
    return
  }
  const ensureWorkers = ephemeralWorkerMode() ? null : getFleetScaler()
  void ensureWorkers?.(1)
  for (const id of noteSetIds) {
    clearTimeout(plannedLooks.get(id))
    // Without the Machines API nothing starts a worker but a poke.
    const look = setTimeout(() => {
      plannedLooks.delete(id)
      findWaitingSets({ idleMs: 0, only: [id] })
        .then((waiting) => {
          if (waiting.length > 0) kickReadyCheck(id, orgId)
        })
        .catch((err: unknown) => {
          // The recovery sweep finds the set.
          log.warn("could not look for a waiting set", { noteSetId: id, error: err instanceof Error ? err.message : String(err) })
        })
    }, ensureWorkers ? NOT_TAKEN_MS : WAITING_SET_MS)
    look.unref()
    plannedLooks.set(id, look)
  }
}
