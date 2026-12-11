/**
 * A single timed pipeline operation. Sinks persist these as an append-only
 * historical record used to find performance bottlenecks. Identifiers are
 * optional so deep stages (e.g. OCR sub-passes inside @notegruva/core) can
 * emit timings even when they don't know the note-set/file context.
 */
export interface TimingEvent {
  /** Dotted stage name, e.g. "pdf-split", "orient", "extract", "ocr.paddle-base". */
  stage: string
  /** Wall-clock duration in milliseconds. */
  durationMs: number
  /** Whether the timed operation completed without throwing. */
  success: boolean
  /** ISO-8601 timestamp recorded when the event was emitted. */
  ts: string
  noteSetId?: string
  fileId?: string
  pageNumber?: number
  /** Free-form dimensions for later analysis (method, byte size, error, …). */
  detail?: Record<string, unknown>
}

/**
 * Token usage of one LLM/VLM API call, as the provider reported it. The field
 * names are the common denominator across vendors (Anthropic's
 * `input_tokens`/`cache_read_input_tokens`, Gemini's `promptTokenCount`/
 * `cachedContentTokenCount`); a provider that reports no usage leaves the
 * whole object out and the call is still counted.
 */
export interface LlmUsage {
  inputTokens: number
  outputTokens: number
  /** Input tokens served from the provider's prompt cache (billed cheaper). */
  cacheReadTokens?: number
  /** Input tokens written to the prompt cache (billed dearer). */
  cacheWriteTokens?: number
}

/**
 * `detail` of an {@link LLM_CALL_STAGE} event: one row per model call, so the
 * cost of a note set is a sum over its rows priced by `provider`/`model`.
 * `task` names what the call was for (`ocr-vision`, `rehearsal-marks`,
 * `analyze-metadata`), which is the lever a cost tuning acts on.
 */
export interface LlmCallDetail extends Record<string, unknown> {
  task: string
  provider: string
  model?: string
  serviceTier?: string
  usage?: LlmUsage
}

/** Stage name under which every LLM/VLM API call is recorded. */
export const LLM_CALL_STAGE = "llm.call"

/**
 * The part of a {@link TimingEvent} an emitter knows up front. The {@link timed}
 * helper fills in `durationMs`, `success`, and `ts`.
 */
export type TimingContext = Omit<TimingEvent, "durationMs" | "success" | "ts">

/**
 * A destination for timing events. Implementations are fire-and-forget:
 * `record` must never throw and must not block the caller on I/O. Third-party
 * analytics backends implement this same interface; the built-in
 * file/console/noop sinks (and the app's DB sink) are local implementations.
 */
export interface MetricsSink {
  record(event: TimingEvent): void
  /** Optional flush hook for buffered sinks. */
  flush?(): Promise<void>
}
