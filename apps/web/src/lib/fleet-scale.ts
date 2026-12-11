import { logger } from "@/lib/log"

/**
 * Starting worker machines through the Fly Machines API.
 *
 * The kick used to rely on Fly's proxy alone: a burst of claim requests at the
 * worker flycast service was meant to make the proxy start stopped workers
 * (lib/ingest-fanout.ts). It did not do that reliably. The worker service is
 * raw TCP (no `handlers`), so the proxy counts open connections, not requests;
 * it starts a machine only when every running one is *above* `soft_limit`,
 * which `hard_limit = 1` never allows; and kept-alive connections carry claims
 * straight to the worker they are open to. The claim hold (lib/claim-hold.ts)
 * did not change that. Seen 2026-11-16: a 757-page printer batch ran on 1 of 8
 * workers for 68 minutes (Fly's `fly_app_concurrency` metric shows no other
 * worker until a later batch's kick).
 *
 * So the kick now asks the API directly: list the `worker` machines and start
 * stopped ones until `target` are running. A started worker finds queued pages
 * itself from boot (lib/worker-loop.ts) and stops itself when the queue is dry,
 * so starting is all this needs to do. It needs `MACHINES_API_TOKEN` (an
 * app-scoped deploy token, `fly tokens create deploy -a <app>`); without it the
 * kick falls back to the claim burst.
 */

const log = logger("ingest")

const API_BASE = "https://api.machines.dev/v1"

/** Machine states that already count as a running (or soon running) worker. */
export const RUNNING_STATES = new Set(["created", "starting", "started", "replacing", "updating"])
// "stopping" is in neither set: it cannot be started yet and will not stay up,
// so it leaves the round short and the next kick tries again.

/** Machine states that `start` brings up. */
export const STARTABLE_STATES = new Set(["stopped", "suspended"])

/** A kick per arriving file must not turn into an API call per file. */
const DEFAULT_MIN_INTERVAL_MS = 10_000

export interface WorkerMachine {
  id: string
  state: string
}

export interface MachinesApi {
  /** The app's machines in the `worker` process group. */
  listWorkers(): Promise<WorkerMachine[]>
  start(machineId: string): Promise<void>
}

export type EnsureWorkersResult =
  | { status: "started"; running: number; started: number; failed: number }
  | { status: "skipped"; reason: "in-flight" | "throttled" | "no-target" }
  | { status: "failed"; error: string }

export type FleetScalerDeps = ({
  api: MachinesApi
} | {
  reconcile: (target: number) => Promise<{ running: number; started: number; failed: number }>
}) & {
  now?: () => number
  minIntervalMs?: number
}

async function startProvisionedWorkers(api: MachinesApi, target: number) {
  const workers = await api.listWorkers()
  const running = workers.filter((m) => RUNNING_STATES.has(m.state)).length
  const toStart = workers
    .filter((m) => STARTABLE_STATES.has(m.state))
    .slice(0, Math.max(0, target - running))
  const results = await Promise.allSettled(toStart.map((m) => api.start(m.id)))
  const failed = results.filter((r) => r.status === "rejected").length
  if (failed > 0) {
    const first = results.find((r) => r.status === "rejected")
    log.warn("could not start some worker machines", {
      failed,
      error: first?.reason instanceof Error ? first.reason.message : String(first?.reason),
    })
  }
  return { running, started: toStart.length - failed, failed }
}

/**
 * Returns `ensureWorkers(target)`: make sure at least `target` workers run.
 * One API round at a time per process. A call that arrives during a round is
 * not lost: the largest such target runs as one more round right after. No
 * round within `minIntervalMs` of the last one that reached its target, unless
 * it asks for more workers. Never throws.
 */
export function createFleetScaler(deps: FleetScalerDeps): (target: number) => Promise<EnsureWorkersResult> {
  const now = deps.now ?? Date.now
  const minIntervalMs = deps.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS
  let inFlight = false
  /** The largest target asked for during the running round, 0 when none. */
  let deferredTarget = 0
  /** When the last round that reached its target ran, and that target. */
  let lastAt = Number.NEGATIVE_INFINITY
  let lastTarget = 0

  const round = async (target: number): Promise<EnsureWorkersResult> => {
    inFlight = true
    try {
      const { running, started, failed } = "reconcile" in deps
        ? await deps.reconcile(target)
        : await startProvisionedWorkers(deps.api, target)
      if (started > 0) log.info("started worker machines", { target, running, started })
      // Throttle only a round that got the fleet to its target. A short one (a
      // start failed, a worker was still stopping) lets the next kick try again.
      if (running + started >= target) {
        lastAt = now()
        lastTarget = target
      }
      return { status: "started", running, started, failed }
    } catch (err) {
      const error = err instanceof Error ? err.message : "Unknown error"
      log.warn("could not list worker machines", { error })
      return { status: "failed", error }
    } finally {
      inFlight = false
      const next = deferredTarget
      deferredTarget = 0
      if (next > 0) void ensure(next)
    }
  }

  const ensure = async (target: number): Promise<EnsureWorkersResult> => {
    if (target <= 0) return { status: "skipped", reason: "no-target" }
    if (inFlight) {
      deferredTarget = Math.max(deferredTarget, target)
      return { status: "skipped", reason: "in-flight" }
    }
    if (now() - lastAt < minIntervalMs && target <= lastTarget) return { status: "skipped", reason: "throttled" }
    return round(target)
  }
  return ensure
}

/** A deploy token is sent as is (`FlyV1 …`); any other token as a bearer token. */
export function authorizationHeader(token: string): string {
  return token.startsWith("FlyV1 ") ? token : `Bearer ${token}`
}

function isWorkerMachine(value: unknown): value is WorkerMachine & { config?: { metadata?: Record<string, unknown> } } {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "state" in value &&
    typeof value.state === "string"
  )
}

/**
 * The Machines API over `fetch`, limited to one process group of the app:
 * `worker` here, or every machine with `group` null (the OMR app has one
 * kind of machine, `lib/omr-machine.ts`).
 */
export function flyMachinesApi(
  app: string,
  token: string,
  fetchFn: typeof fetch = fetch,
  group: string | null = "worker",
): MachinesApi {
  const headers = { Authorization: authorizationHeader(token), "Content-Type": "application/json" }
  const appUrl = `${API_BASE}/apps/${encodeURIComponent(app)}/machines`
  return {
    async listWorkers() {
      const query = group === null ? "" : `?metadata.fly_process_group=${encodeURIComponent(group)}`
      const res = await fetchFn(`${appUrl}${query}`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`list machines: HTTP ${res.status}`)
      const body: unknown = await res.json()
      if (!Array.isArray(body)) throw new Error("list machines: not an array")
      return body
        .filter(isWorkerMachine)
        .filter((m) => group === null || m.config?.metadata?.fly_process_group === group)
        .map((m) => ({ id: m.id, state: m.state }))
    },
    async start(machineId) {
      const res = await fetchFn(`${appUrl}/${encodeURIComponent(machineId)}/start`, {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(30_000),
      })
      if (!res.ok) throw new Error(`start ${machineId}: HTTP ${res.status}`)
    },
  }
}

const SCALER_KEY = Symbol.for("@notegruva/web#fleet-scaler")

/**
 * The process's scaler, or null when the API is not configured (dev, or no
 * `MACHINES_API_TOKEN` yet). On `globalThis` so every copy of this module in
 * the process shares one throttle.
 */
export function getFleetScaler(): ((target: number) => Promise<EnsureWorkersResult>) | null {
  const token = process.env.MACHINES_API_TOKEN?.trim()
  const app = process.env.FLY_APP_NAME?.trim()
  if (!token || !app) return null
  const g = globalThis as { [SCALER_KEY]?: (target: number) => Promise<EnsureWorkersResult> }
  g[SCALER_KEY] ??= createFleetScaler({ api: flyMachinesApi(app, token) })
  return g[SCALER_KEY]
}
