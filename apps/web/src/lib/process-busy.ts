/**
 * Whether this process is doing work that must not be cut off, and when it
 * last did useful work, so a worker machine knows when it may stop itself
 * (lib/worker-loop.ts). The drain holds it while it runs, and the ready-check
 * holds it from its settle timer to the end of Phase 2.
 *
 * The state lives on `globalThis`: the boot hook and the routes load separate
 * copies of the modules that do the work, and the worker loop must see them
 * all.
 */

const STATE_KEY = Symbol.for("@notegruva/web#busy")

export interface BusyState {
  /** Work running now. */
  holds: number
  /** Epoch ms of the last start, end or step of any work. No progress for long = stuck. */
  lastProgress: number
  /**
   * Epoch ms of the last page finished (done or failed), or of boot. An idle
   * worker stops this long after it. Holds ending do not count: the recovery
   * sweep pokes stuck sets every minute, and a ready-check that finds nothing
   * to do must not keep the machine up.
   */
  lastPageDone: number
  /** Epoch ms of the last warm poke: an upload is in flight, pages are coming. */
  lastWarm: number
}

function state(): BusyState {
  const g = globalThis as { [STATE_KEY]?: BusyState }
  const now = Date.now()
  g[STATE_KEY] ??= { holds: 0, lastProgress: now, lastPageDone: now, lastWarm: 0 }
  return g[STATE_KEY]
}

/** Mark work as running. Returns the function that ends it (safe to call twice). */
export function holdBusy(): () => void {
  const s = state()
  s.holds++
  s.lastProgress = Date.now()
  let released = false
  return () => {
    if (released) return
    released = true
    s.holds--
    s.lastProgress = Date.now()
  }
}

/** A page finished, done or failed. */
export function notePageDone(): void {
  const s = state()
  const now = Date.now()
  s.lastProgress = now
  s.lastPageDone = now
}

/**
 * A warm poke: an upload is in flight, so keep an idle worker up for its
 * pages. Not progress, so it never hides stuck work.
 */
export function noteWarmPoke(): void {
  state().lastWarm = Date.now()
}

/** A copy of the current state. */
export function busyState(): BusyState {
  const s = state()
  return { holds: s.holds, lastProgress: s.lastProgress, lastPageDone: s.lastPageDone, lastWarm: s.lastWarm }
}

/** Test seam: back to idle, as of now. */
export function __resetBusyForTests(): void {
  const s = state()
  const now = Date.now()
  s.holds = 0
  s.lastProgress = now
  s.lastPageDone = now
  s.lastWarm = 0
}
