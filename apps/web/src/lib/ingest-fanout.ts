/**
 * Multi-machine fan-out for the kick (`lib/ingest-kick.ts`, invoked server-side
 * from the upload + recovery routes). The pull queue (lib/ingest-queue.ts)
 * already lets any number of machines drain one note set concurrently; this
 * module decides *how many* drainers to summon and pokes them awake.
 *
 * The mechanism is Fly's concurrency-based autostart: firing `N` concurrent
 * `POST /api/ingest/claim` requests at the **worker group's flycast service**
 * is itself the scaling signal — the burst exceeds the worker service's
 * `soft_limit`, so the Fly proxy auto-starts worker machines and spreads the
 * requests across them. A worker that is already draining keeps its claim open
 * for a short while, so it counts as occupied (lib/claim-hold.ts).
 *
 * That proxy path proved unreliable (the worker service is raw TCP, see
 * lib/fleet-scale.ts), so with `MACHINES_API_TOKEN` set the kick starts
 * workers through the Fly Machines API and this burst is only the fallback.
 *
 * `CLAIM_FANOUT_URL` is the dev/prod switch. When **unset** (local dev: one
 * process, no proxy, no process groups) the kick skips HTTP and drains
 * in-process — exactly Phase 1's behavior. When **set** (prod: the worker
 * flycast address, e.g. `http://notegruva.flycast:8080`) the kick fans out.
 */

/** Worker flycast address, or null in dev (single-process, in-process drain). */
export function getFanoutUrl(): string | null {
  const url = process.env.CLAIM_FANOUT_URL?.trim()
  return url ? url.replace(/\/+$/, "") : null
}

/**
 * Headers for an outbound claim/warm POST. Carries the shared `INGEST_CLAIM_TOKEN`
 * (when set) so the claim endpoint — which is exempt from the WorkOS session gate
 * because it's machine-to-machine — can authenticate the request.
 */
function claimHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  const token = process.env.INGEST_CLAIM_TOKEN?.trim()
  if (token) headers["x-ingest-claim-token"] = token
  return headers
}

/** Upper bound on concurrent drainers — must not exceed the provisioned worker pool. */
/** Read a positive integer deployment setting, using the default when unset or invalid. */
export function positiveIngestInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

const MAX_FLEET = positiveIngestInt(process.env.MAX_FLEET, 8)

/** `MAX_FLEET`: the most workers the kick or a warm-up asks for. */
export function maxFleet(): number {
  return MAX_FLEET
}

/** Target pages per drainer; sets how aggressively queue depth maps to width. */
const PAGES_PER_MACHINE = positiveIngestInt(process.env.PAGES_PER_MACHINE, 10)

/**
 * How many claim requests to fire for `pendingCount` queued files:
 * `clamp(ceil(pending / PAGES_PER_MACHINE), 1, MAX_FLEET)`. `N` is purely how
 * many concurrent claim requests we fire; the Fly proxy starts the matching
 * number of worker machines. Firing more than the provisioned pool is harmless
 * (extra requests just queue) but buys no extra parallelism, hence the clamp.
 */
export function computeFanoutWidth(
  pendingCount: number,
  maxFleet: number = MAX_FLEET,
  pagesPerMachine: number = PAGES_PER_MACHINE,
): number {
  if (pendingCount <= 0) return 0
  const perMachine = Math.max(1, pagesPerMachine)
  const ceiling = Math.max(1, maxFleet)
  return Math.min(ceiling, Math.max(1, Math.ceil(pendingCount / perMachine)))
}

/**
 * Fire `n` fire-and-forget claim requests at the worker flycast service. We do
 * NOT await the responses: each claim endpoint runs a full drain before
 * replying, so awaiting would block the kick for the whole burst. On a
 * persistent Node server the outbound requests outlive this function and
 * complete independently. Errors are swallowed — a failed poke is recoverable
 * (the resume loop re-kicks, and stale claims are swept).
 */
export function fanOutClaims(fanoutUrl: string, noteSetId: string, n: number): void {
  const body = JSON.stringify({ noteSetId })
  for (let i = 0; i < n; i++) {
    void fetch(`${fanoutUrl}/api/ingest/claim`, {
      method: "POST",
      headers: claimHeaders(),
      body,
    }).catch(() => {
      // Best-effort: a dropped poke is recovered by the resume loop / stale sweep.
    })
  }
}

/** A worker that has not answered a ready-check poke by now did not get it. */
const POKE_TIMEOUT_MS = 30_000

/**
 * One claim request whose answer matters: did a worker take it? Unlike the
 * burst above, a ready-check poke starts no drain, so the worker answers at
 * once. False when the request failed, timed out, or met a stopping machine.
 */
export async function pokeClaim(fanoutUrl: string, noteSetId: string): Promise<boolean> {
  try {
    const res = await fetch(`${fanoutUrl}/api/ingest/claim`, {
      method: "POST",
      headers: claimHeaders(),
      body: JSON.stringify({ noteSetId }),
      signal: AbortSignal.timeout(POKE_TIMEOUT_MS),
    })
    return res.ok
  } catch {
    return false
  }
}

/**
 * Pre-warm the worker fleet while an upload is still in flight, so the real
 * claim burst (fired once pages land) hits already-running machines instead of
 * paying the cold-start boot (~8s) and tripping the proxy's "can't reach app".
 *
 * Each `{ warm: true }` request returns immediately from the claim endpoint
 * (no drain) — its only job is to be the autostart signal — so warming doesn't
 * hold connections or stack against the worker `hard_limit`. Fired from the
 * client's `uploading: true` heartbeat (see /api/ingest/uploading), it also
 * keeps the fleet awake for the duration of a long upload (each poke keeps
 * an idle worker up, see `noteWarmPoke` in lib/process-busy.ts). We warm the whole fleet
 * because the dominant upload is one large PDF whose pages will need all of
 * them; a warmed machine that gets no work stops itself after
 * `WORKER_IDLE_EXIT_MS` (lib/worker-loop.ts).
 */
export function warmWorkers(fanoutUrl: string, n: number = MAX_FLEET): void {
  const body = JSON.stringify({ warm: true })
  for (let i = 0; i < n; i++) {
    void fetch(`${fanoutUrl}/api/ingest/claim`, {
      method: "POST",
      headers: claimHeaders(),
      body,
    }).catch(() => {
      // Best-effort: a missed warm just means the real kick pays cold-start.
    })
  }
}
