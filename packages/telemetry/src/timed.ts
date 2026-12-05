import { getMetricsSink } from "./registry.js"
import { LLM_CALL_STAGE, type LlmCallDetail, type TimingContext, type TimingEvent } from "./types.js"

/** Emit a fully-formed timing event to the active sink. Never throws. */
export function recordTiming(event: Omit<TimingEvent, "ts">): void {
  try {
    getMetricsSink().record({ ...event, ts: new Date().toISOString() })
  } catch {
    // A sink must never break its caller; swallow defensively.
  }
}

/**
 * Time an async operation and record its duration against the active sink,
 * tagging success or failure. On failure the original error is re-thrown so
 * control flow is unaffected; the recording itself is fire-and-forget.
 */
export async function timed<T>(context: TimingContext, fn: () => Promise<T>): Promise<T> {
  const start = performance.now()
  try {
    const result = await fn()
    recordTiming({ ...context, durationMs: Math.round(performance.now() - start), success: true })
    return result
  } catch (err) {
    recordTiming({
      ...context,
      durationMs: Math.round(performance.now() - start),
      success: false,
      detail: { ...context.detail, error: err instanceof Error ? err.message : String(err) },
    })
    throw err
  }
}

/**
 * Record one LLM/VLM API call under {@link LLM_CALL_STAGE}: its wall time,
 * whether it succeeded, and the provider's token usage. `context` carries the
 * note set / file the call was made for, so the cost report can attribute it.
 */
export function recordLlmCall(
  context: Omit<TimingContext, "stage" | "detail">,
  detail: LlmCallDetail,
  durationMs: number,
  success: boolean,
  error?: unknown,
): void {
  recordTiming({
    ...context,
    stage: LLM_CALL_STAGE,
    durationMs: Math.round(durationMs),
    success,
    detail: success
      ? detail
      : { ...detail, error: error instanceof Error ? error.message : String(error) },
  })
}
