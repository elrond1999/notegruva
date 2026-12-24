import type { DrainRunner } from "@/lib/drain-runner"
import type { BusyState } from "@/lib/process-busy"
import { logger } from "@/lib/log"

/**
 * What a worker machine does each time it looks at the queue
 * (lib/worker-loop.ts runs it every few seconds). Kept apart from the loop so
 * it can be tested without a database or OCR.
 */

const log = logger("ingest")

export type StopReason = "idle" | "stalled" | "max-uptime"

export type TickOutcome =
  | "shutting-down"
  | "busy"
  | "draining"
  | "idle"
  | { stopped: StopReason }

export interface WorkerTickDeps {
  runner: Pick<DrainRunner, "request" | "isRunning">
  tryHomr?: () => Promise<boolean>
  findQueued: () => Promise<string[]>
  /** Start the analysis of sets that wait for one; how many it started (lib/waiting-sets.ts). */
  startWaiting: () => Promise<number>
  runExport?: () => Promise<boolean>
  busy: () => BusyState
  shuttingDown: () => boolean
  stop: (reason: StopReason) => void
  now: () => number
  idleExitMs: number
  stallExitMs: number
  /** How long this process has run. */
  uptimeMs: () => number
  /** Past this uptime, `longRun` is called on every tick (the caller reports once). */
  uptimeAlertMs: number
  /** Past this uptime the worker stops itself, working or not: a bound on cost. */
  maxUptimeMs: number
  longRun: (uptimeMs: number) => void
}

/** One look for work: drain and analyze what is there, or stop once idle (or stuck) long enough. */
export async function workerTick(deps: WorkerTickDeps): Promise<TickOutcome> {
  if (deps.shuttingDown()) return "shutting-down"

  // A worker normally lives minutes (the longest before 2026-11-09: 41 min).
  // One that runs for hours costs money whatever it is doing: report it, and
  // past the cap stop it. The shutdown hands its pages back to the queue.
  const uptime = deps.uptimeMs()
  if (uptime >= deps.maxUptimeMs) {
    deps.stop("max-uptime")
    return { stopped: "max-uptime" }
  }
  if (uptime >= deps.uptimeAlertMs) deps.longRun(uptime)

  const working = () => deps.runner.isRunning() || deps.busy().holds > 0

  if (working()) {
    if (deps.now() - deps.busy().lastProgress <= deps.stallExitMs) return "busy"
    deps.stop("stalled")
    return { stopped: "stalled" }
  }

  // A failed lookup counts as an empty queue, so a database that stays down
  // cannot keep the machine running. The sweep re-kicks what is left.
  const queued = await deps.findQueued().catch((err: unknown) => {
    log.warn("worker could not read the queue", { error: err instanceof Error ? err.message : String(err) })
    return [] as string[]
  })
  if (queued.length > 0) {
    // The first starts the drain, the rest wait behind it in the runner.
    for (const noteSetId of queued) {
      void deps.runner.request(noteSetId).catch((err: unknown) => {
        log.warn("worker drain failed", { noteSetId, error: err instanceof Error ? err.message : String(err) })
      })
    }
    return "draining"
  }

  if (!working() && !deps.shuttingDown() && deps.tryHomr) {
    const claimed = await deps.tryHomr().catch(() => {
      log.warn("worker could not read the Homr queue")
      return false
    })
    if (claimed) return "draining"
  }
  // Then sets whose pages are all read and whose analysis nobody started: the
  // wake-up call after a page move or a re-run can get lost on the way here.
  const started = await deps.startWaiting().catch((err: unknown) => {
    log.warn("worker could not look for waiting note sets", { error: err instanceof Error ? err.message : String(err) })
    return 0
  })
  if (started > 0) return "draining"

  // Only take an export when the ingest queue is empty. After a long
  // export, look again before considering idle shutdown.
  if (!working() && !deps.shuttingDown() && deps.runExport) {
    const exported = await deps.runExport().catch(() => {
      log.warn("could not claim download")
      return false
    })
    if (exported) return "draining"
  }

  // Idle since the last page finished (or boot), unless an upload is in
  // flight. Look again right before stopping: a claim may have started work.
  const { lastPageDone, lastWarm } = deps.busy()
  if (working() || deps.now() - Math.max(lastPageDone, lastWarm) < deps.idleExitMs) return "idle"
  deps.stop("idle")
  return { stopped: "idle" }
}
