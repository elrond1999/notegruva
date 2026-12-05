/**
 * The last guard on cost: no `worker` or `sync` process runs past a fixed
 * time, whatever it is doing (docs/spec.md, *Cost alerts*).
 *
 * Fly's auto-stop does not watch these machines; they stop themselves when
 * their queue is empty (lib/worker-loop.ts, lib/external/sync-queue.ts). That
 * code needs the app to boot and to have started its loop. This is a plain
 * timer that `server.ts` starts first, so it also stops a machine whose loop
 * never started, an extra machine a deploy left behind, and a sync that hangs.
 * It must stay free of the database and of those loops.
 *
 * Work cut short is safe: a worker's pages go back to the queue, and a sync
 * is taken up again from its last uploaded part.
 *
 * Relative imports only: server.ts loads this file under tsx.
 */

/** Above a worker's own limit (4 h plus up to 30 min), so that one, which
 *  reports what the worker was doing, comes first; below the 5 h the cost
 *  watch workflow alerts at. */
const DEFAULT_MAX_MS = 4.75 * 60 * 60_000

/** The longest delay `setTimeout` takes; above it, it fires at once. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/** The process groups that stop themselves. `web` is stopped by Fly, and may
 *  serve people all day. */
const SELF_STOPPING_GROUPS = new Set(["worker", "sync"])

export interface MachineLifetimeEnv {
  FLY_PROCESS_GROUP?: string
  MACHINE_MAX_UPTIME_MS?: string
}

/** How long this process may run, or null when it has no limit. */
export function maxLifetimeMs(env: MachineLifetimeEnv): number | null {
  if (!SELF_STOPPING_GROUPS.has(env.FLY_PROCESS_GROUP ?? "")) return null
  const configured = Number(env.MACHINE_MAX_UPTIME_MS)
  return Math.min(configured > 0 ? configured : DEFAULT_MAX_MS, MAX_TIMEOUT_MS)
}

/** Call `stop` once this process has run its time. A no-op where there is no limit. */
export function startMachineLifetime(env: MachineLifetimeEnv, stop: (limitMs: number) => void): void {
  const limit = maxLifetimeMs(env)
  if (limit === null) return
  setTimeout(() => stop(limit), limit).unref()
}
