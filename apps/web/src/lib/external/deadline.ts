/**
 * A time limit for a call that has none of its own. Playwright's
 * `tracing.stop` and `storageState` take no timeout, and one of them held a
 * sync for 44 minutes on 2026-11-12 (docs/spec.md, *Sync queue* → *Stall
 * watch*). The call itself is not cancelled: the caller stops waiting for it.
 */
export class DeadlineError extends Error {
  constructor(what: string, ms: number) {
    super(`${what} did not finish in ${Math.round(ms / 1000)} s`)
    this.name = "DeadlineError"
  }
}

/** `promise`, or a `DeadlineError` naming `what` once `ms` has passed. */
export async function withDeadline<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError(what, ms)), ms)
  })
  try {
    return await Promise.race([promise, late])
  } finally {
    clearTimeout(timer)
  }
}
