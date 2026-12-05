/**
 * One drain per worker process. The claim endpoint must never run two
 * `drainQueue` loops side by side: worker memory is sized for
 * `OCR_CONCURRENCY` pages at once, and a second drain doubles that. A page
 * peaked near 6 GB until the memory fixes of 2026-11-09 (about 1.5 GB
 * since), so two at once OOM-killed the 8 GB worker and every page in flight
 * on it started over.
 *
 * Fly's `hard_limit = 1` is not enough on its own. It counts open requests,
 * and the kick's fire-and-forget `fetch` gives up after 5 min (undici's default
 * headers timeout) while the drain keeps running. The proxy then sees a free
 * slot and routes the next claim to the same machine. Seen 2026-10-29: every
 * worker stacked a second drain exactly 5 min after its first and crash-looped.
 *
 * So the rule lives here: while a drain runs, a claim for another note set is
 * queued and drained next by the same loop, and a claim for a set already
 * running or queued is a no-op. Either way `request` returns at once and no
 * second drain starts. The claim route may still keep the HTTP request open
 * for a short while after that, so Fly wakes another worker for the pages
 * that wait (lib/claim-hold.ts).
 */

export interface DrainCounts {
  claimed: number
  failed: number
}

export type DrainRequestResult =
  | { status: "drained"; counts: DrainCounts }
  | { status: "queued" }

export interface DrainRunner {
  /** Drain `noteSetId` now, or queue it behind the drain already running. */
  request(noteSetId: string, batchSize?: number): Promise<DrainRequestResult>
  /** True while a drain loop is running in this process. */
  isRunning(): boolean
}

export function createDrainRunner(
  drain: (noteSetId: string, batchSize?: number) => Promise<DrainCounts>,
  opts: { shouldStop?: () => boolean } = {},
): DrainRunner {
  const shouldStop = opts.shouldStop ?? (() => false)
  /** Note sets waiting for the running loop (with their batch size), in arrival order. */
  const waiting = new Map<string, number | undefined>()
  let current: string | null = null

  const runOne = async (noteSetId: string, batchSize?: number): Promise<DrainCounts> => {
    current = noteSetId
    try {
      return await drain(noteSetId, batchSize)
    } catch {
      // drainQueue marks failing pages itself; a throw here is a lookup or DB
      // error. Count nothing and move on so the queued sets still get drained.
      return { claimed: 0, failed: 0 }
    }
  }

  return {
    isRunning: () => current !== null,

    async request(noteSetId, batchSize) {
      if (current !== null) {
        if (current !== noteSetId && !waiting.has(noteSetId)) waiting.set(noteSetId, batchSize)
        return { status: "queued" }
      }
      try {
        const counts = await runOne(noteSetId, batchSize)
        // Drain what arrived meanwhile. A stopping machine leaves the rest:
        // the next drain elsewhere takes those pages.
        while (!shouldStop()) {
          const first = waiting.entries().next()
          if (first.done) break
          const [next, nextBatchSize] = first.value
          waiting.delete(next)
          await runOne(next, nextBatchSize)
        }
        return { status: "drained", counts }
      } finally {
        current = null
        waiting.clear()
      }
    },
  }
}
