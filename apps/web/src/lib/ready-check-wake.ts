import type { EnsureWorkersResult } from "@/lib/fleet-scale"
import { logger } from "@/lib/log"

/**
 * Get a worker to run one note set's ready-check, which starts its analysis.
 *
 * This used to be one fire-and-forget claim request with its error swallowed.
 * A page move sends two at once (the set the page left, and the one it went
 * to), and with no worker running the second often got nowhere: in 10 moves
 * from 12 Nov to 20 Dec 2026, one of the two sets always waited over 2 minutes,
 * until the recovery sweep found it. So the kick now starts a worker through
 * the Machines API the way the page kick does, looks at the answer to its
 * poke, and tries once more. What still slips through is taken by the next
 * worker that looks (lib/waiting-sets.ts).
 */

const log = logger("ingest")

/** Past the fleet scaler's 10 s throttle, so the second try may start a worker. */
export const WAKE_RETRY_MS = 11_000

/** A started worker needs about 8 s before it can answer. */
export const WORKER_BOOT_MS = 10_000

const TRIES = 2

export interface WakeDeps {
  /** Null when the Machines API is not configured: the poke is then all there is. */
  ensureWorkers: ((target: number) => Promise<EnsureWorkersResult>) | null
  /** Whether a worker took the poke. */
  poke: (noteSetId: string) => Promise<boolean>
  sleep?: (ms: number) => Promise<void>
}

/** Resolves true once a worker has answered for the set. Never throws. */
export async function wakeForReadyCheck(noteSetId: string, deps: WakeDeps): Promise<boolean> {
  const sleep = deps.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    const fleet = await deps.ensureWorkers?.(1)
    // Let a worker that starts now come up first: poked while it boots, Fly's
    // proxy would start another one. It looks for waiting sets by itself at
    // boot, but not for a batch's staging set, so the poke still goes out.
    if (fleet?.status === "started" && fleet.started > 0) await sleep(WORKER_BOOT_MS)
    if (await deps.poke(noteSetId)) return true
    log.info("no worker took the ready-check poke", { noteSetId, attempt, fleet: fleet?.status ?? "no api" })
    if (attempt < TRIES) await sleep(WAKE_RETRY_MS)
  }
  return false
}
