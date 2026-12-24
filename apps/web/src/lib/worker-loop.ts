import { runExport } from "./download-worker"
import { db } from "@/db/index"
import { noteSets } from "@/db/schema"
import { getStorage } from "@/lib/storage"
import { drainQueue, findQueuedNoteSets } from "@/lib/ingest-queue"
import { createDrainRunner } from "@/lib/drain-runner"
import type { DrainCounts, DrainRunner } from "@/lib/drain-runner"
import { checkNoteSetReady } from "@/lib/note-set-ready"
import { isShuttingDown } from "@/lib/shutdown"
import { busyState, holdBusy } from "@/lib/process-busy"
import { workerTick } from "@/lib/worker-tick"
import type { StopReason, WorkerTickDeps } from "@/lib/worker-tick"
import { createWaitingSetTaker } from "@/lib/waiting-sets"
import { noteStopReason } from "@/lib/metrics/machine"
import { logger } from "@/lib/log"
import { eq } from "drizzle-orm"

/**
 * A worker machine owns its lifetime (docs/spec.md, *Ingestion: pull queue &
 * autoscale*), the way the `sync` machine does.
 *
 * Fly's auto-stop is disabled for the `worker` group (fly.toml), because it
 * cut the fleet down during big uploads: it stops a machine with no open
 * request, and the kick's claim request gives up after 5 minutes while the
 * drain runs on. And a worker that Fly restarted after running out of memory
 * got no claim at all, so it sat idle until Fly stopped it. Seen 2026-11-09:
 * a 242-page printer batch ran on 8 workers for 10 minutes, then on 3 to 5.
 *
 * So each worker, from boot:
 * - looks for queued pages every `TICK_MS` while it is not working, and drains
 *   them, whichever note set they belong to;
 * - with no pages queued, starts the analysis of sets that wait for one and
 *   that nobody took (lib/waiting-sets.ts);
 * - stops itself (the normal shutdown path in `server.ts`, exit 0, which the
 *   restart policy leaves stopped) once it has had nothing to do for
 *   `WORKER_IDLE_EXIT_MS`;
 * - stops itself too if its work makes no progress for `WORKER_STALL_EXIT_MS`
 *   (a hung page), since nothing else would stop the machine now. The
 *   shutdown hands its pages back to the queue.
 */

const log = logger("ingest")

const OCR_CONCURRENCY = Number(process.env.OCR_CONCURRENCY) || 4

/** How often a worker that is not working looks for work. */
const TICK_MS = 10_000

/** A worker with nothing to do for this long stops itself. */
function idleExitMs(): number {
  return Number(process.env.WORKER_IDLE_EXIT_MS) || 2 * 60_000
}

/**
 * Work that has not moved for this long is stuck (a page takes under 2
 * minutes, Phase 2 a few). The worker stops itself rather than run forever.
 */
function stallExitMs(): number {
  return Number(process.env.WORKER_STALL_EXIT_MS) || 30 * 60_000
}

/**
 * A worker up this long is reported (an error, so it alerts): workers
 * normally live minutes, so hours mean money is being spent on something.
 */
function uptimeAlertMs(): number {
  return Number(process.env.WORKER_UPTIME_ALERT_MS) || 2 * 60 * 60_000
}

/**
 * A worker up this long stops itself, working or not: a hard bound on cost.
 * Each process adds up to 30 min at random, so workers booted together (one
 * deploy, one warm burst) do not all stop in the same minute mid-drain.
 */
const MAX_UPTIME_JITTER_MS = Math.round(Math.random() * 30 * 60_000)
function maxUptimeMs(): number {
  return (Number(process.env.WORKER_MAX_UPTIME_MS) || 4 * 60 * 60_000) + MAX_UPTIME_JITTER_MS
}

/** Drain one note set's queue on this machine, then run its ready-check. */
async function drainNoteSet(noteSetId: string, batchSize?: number): Promise<DrainCounts> {
  const release = holdBusy()
  try {
    const noteSet = await db.query.noteSets.findFirst({
      where: eq(noteSets.id, noteSetId),
      columns: { storageMode: true, orgId: true },
    })
    if (!noteSet) return { claimed: 0, failed: 0 }

    const counts = await drainQueue(noteSetId, getStorage(noteSet.storageMode), {
      batchSize: batchSize ?? OCR_CONCURRENCY,
    })

    // Idempotent: re-checks "all files terminal?" and starts Phase 2 only once.
    // Safe for every machine that goes idle to call; only the last one wins.
    // No user session here (token-authed worker): the org context is the note
    // set's own org, the unit of authorization fixed at creation. Not on a
    // stopping machine: its drain stopped early, and Phase 2 would be cut off.
    if (!isShuttingDown()) checkNoteSetReady(noteSetId, noteSet.orgId)
    return counts
  } finally {
    release()
  }
}

const RUNNER_KEY = Symbol.for("@notegruva/web#drain-runner")

/**
 * The one drain runner of this process (see lib/drain-runner.ts for why there
 * is one). On `globalThis`: the claim route and the boot hook load separate
 * copies of this module and must share it.
 */
export function getDrainRunner(): DrainRunner {
  const g = globalThis as { [RUNNER_KEY]?: DrainRunner }
  g[RUNNER_KEY] ??= createDrainRunner(drainNoteSet, { shouldStop: isShuttingDown })
  return g[RUNNER_KEY]
}

/** Only machines of the Fly `worker` group run the loop. */
export function isWorkerMachine(): boolean {
  return process.env.FLY_PROCESS_GROUP === "worker"
}

function stopSelf(reason: StopReason): void {
  noteStopReason(reason)
  const context = { busy: busyState(), uptimeMin: Math.round(process.uptime() / 60) }
  if (reason === "stalled") {
    log.error("worker made no progress, stopping the machine", undefined, context)
  } else if (reason === "max-uptime") {
    log.error("worker reached its maximum uptime, stopping the machine", undefined, context)
  } else {
    log.info("ingest queue empty, stopping the worker machine")
  }
  process.kill(process.pid, "SIGTERM")
}

let longRunReported = false

/** Once per process: an error, so Sentry alerts on it (docs/spec.md, *Cost alerts*). */
function reportLongRun(uptimeMs: number): void {
  if (longRunReported) return
  longRunReported = true
  log.error("worker machine has been running for hours", undefined, {
    uptimeMin: Math.round(uptimeMs / 60_000),
    maxUptimeMin: Math.round(maxUptimeMs() / 60_000),
    busy: busyState(),
  })
}

const LOOP_KEY = Symbol.for("@notegruva/web#worker-loop")

/**
 * Start the worker loop, once per process. Called at boot and by every claim
 * request (in case boot did not get to it). A no-op off the `worker` group.
 */
export function startWorkerLoop(): void {
  if (!isWorkerMachine()) return
  const g = globalThis as { [LOOP_KEY]?: boolean }
  if (g[LOOP_KEY]) return
  g[LOOP_KEY] = true

  const deps: WorkerTickDeps = {
    runner: getDrainRunner(),
    tryHomr: process.env.NOTESTUDIO_ENABLED === "true" && process.env.STUDIO_HOMR_WORKERS === "true" && process.env.STUDIO_HOMR_PYTHON
      ? async () => (await import("@/lib/studio/queue")).tryHomr()
      : undefined,
    findQueued: () => findQueuedNoteSets(),
    startWaiting: createWaitingSetTaker({ start: checkNoteSetReady }),
    runExport: () => runExport(),
    busy: busyState,
    shuttingDown: isShuttingDown,
    stop: stopSelf,
    now: Date.now,
    idleExitMs: idleExitMs(),
    stallExitMs: stallExitMs(),
    uptimeMs: () => process.uptime() * 1000,
    uptimeAlertMs: uptimeAlertMs(),
    maxUptimeMs: maxUptimeMs(),
    longRun: reportLongRun,
  }
  const tick = (): void => {
    workerTick(deps)
      .then((outcome) => {
        if (outcome === "shutting-down" || typeof outcome === "object") return
        setTimeout(tick, TICK_MS).unref()
      })
      .catch((err: unknown) => {
        log.warn("worker loop tick failed", { error: err instanceof Error ? err.message : String(err) })
        setTimeout(tick, TICK_MS).unref()
      })
  }
  log.info("worker loop started", { idleExitMs: deps.idleExitMs })
  tick()
}
