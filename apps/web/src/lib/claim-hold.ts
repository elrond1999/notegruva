/**
 * Holding a claim open so Fly wakes another worker.
 *
 * Fly starts a stopped worker only when the running ones look occupied, and
 * it judges that by open requests (`fly.toml`, worker `[[services]]`:
 * `soft_limit = 1`, `hard_limit = 1`). A worker that is already draining
 * answers a claim `queued` (lib/drain-runner.ts). When it answered at once,
 * its slot never looked taken: every claim of a burst landed on that one
 * worker and no other machine started. A worker finds queued pages itself,
 * from boot (lib/worker-loop.ts), so it was nearly always draining already
 * when the claims arrived. Seen 2026-11-11: a printer batch of 114 pages ran
 * on 1 of 8 workers for 48 minutes.
 *
 * So such a claim is held open for a short while when its note set still has
 * pages no worker has taken. The slot looks taken, the proxy sends the next
 * claim of the burst to a stopped machine, that machine boots and its own
 * loop takes pages. The hold starts no drain: one process still runs one.
 *
 * Not held:
 * - a claim for a set with nothing queued (a ready-check or recovery poke):
 *   there is no work another machine could take;
 * - a claim on a machine that is stopping, or whose drain just ended;
 * - a second claim while one is held (possible only around the proxy, which
 *   allows one request per worker), so holds never pile up on a process.
 */

/** How long a claim is held, by default. Far under the kick's 5 min fetch timeout. */
const DEFAULT_HOLD_MS = 20_000

/** The longest hold `CLAIM_HOLD_MS` can ask for. */
const MAX_HOLD_MS = 60_000

/** How often a held claim looks whether it should let go early. */
const POLL_MS = 1_000

/** `CLAIM_HOLD_MS` in ms: unset or not a number is the default, `0` disables the hold. */
export function claimHoldMs(raw: string | undefined = process.env.CLAIM_HOLD_MS): number {
  const value = raw?.trim()
  if (!value) return DEFAULT_HOLD_MS
  const ms = Number(value)
  if (!Number.isFinite(ms) || ms < 0) return DEFAULT_HOLD_MS
  return Math.min(ms, MAX_HOLD_MS)
}

export interface ClaimHoldDeps {
  /** How long to hold. 0 disables it. */
  holdMs: number
  /** True while this process runs a drain. */
  isDraining: () => boolean
  shuttingDown: () => boolean
  /** Does this note set have a page a worker could take now? */
  hasQueuedPages: (noteSetId: string) => Promise<boolean>
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
}

export type ClaimHoldOutcome = "held" | "not-held"

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Returns the function the claim route calls for a claim that was answered
 * `queued`. It resolves when the route may answer: at once (`not-held`), or
 * after the hold (`held`), which ends early when the drain ends or the
 * machine starts to stop.
 */
export function createClaimHold(deps: ClaimHoldDeps): (noteSetId: string) => Promise<ClaimHoldOutcome> {
  const sleep = deps.sleep ?? defaultSleep
  const pollMs = Math.max(1, deps.pollMs ?? POLL_MS)
  let holding = false

  const mayHold = (): boolean => deps.isDraining() && !deps.shuttingDown()

  return async (noteSetId) => {
    if (deps.holdMs <= 0 || holding || !mayHold()) return "not-held"
    holding = true
    try {
      // A failed lookup counts as an empty queue: answer at once, as before.
      const queued = await deps.hasQueuedPages(noteSetId).catch(() => false)
      if (!queued) return "not-held"
      for (let waited = 0; waited < deps.holdMs && mayHold(); ) {
        const step = Math.min(pollMs, deps.holdMs - waited)
        await sleep(step)
        waited += step
      }
      return "held"
    } finally {
      holding = false
    }
  }
}
