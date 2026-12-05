/**
 * Tiny retry helpers for the Styreportalen page objects. Playwright throws
 * `Execution context was destroyed` and similar transient errors when an
 * `evaluate()` call races a navigation that's still committing. We absorb
 * those by retrying with a short backoff. Real failures (timeouts on
 * specific selectors, unexpected page shape, etc.) bubble up after the
 * retry budget is spent.
 */

const TRANSIENT_PATTERNS = [
  /Execution context was destroyed/i,
  /most likely because of a navigation/i,
  /frame was detached/i,
  /navigating frame was detached/i,
  /Cannot find context with specified id/i,
]

export function isTransientPlaywrightError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  return TRANSIENT_PATTERNS.some((p) => p.test(err.message))
}

export interface RetryOptions {
  attempts?: number
  initialDelayMs?: number
  /** Optional callback per retry — useful for dev logging. */
  onRetry?: (attempt: number, err: Error) => void
}

/**
 * Run `fn`; if it throws a transient Playwright error, wait and retry up to
 * `attempts - 1` more times. Non-transient errors propagate immediately.
 */
export async function retryTransient<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const attempts = opts.attempts ?? 3
  const initial = opts.initialDelayMs ?? 800
  let lastErr: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn()
    } catch (err) {
      lastErr = err
      if (!isTransientPlaywrightError(err)) throw err
      if (i === attempts - 1) break
      opts.onRetry?.(i + 1, err as Error)
      await new Promise((r) => setTimeout(r, initial * (i + 1)))
    }
  }
  throw lastErr
}
