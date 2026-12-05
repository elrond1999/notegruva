/**
 * One logging surface for every runtime the product has — the Next.js server,
 * the Fly worker drain, the CLI. Code logs against {@link Logger}; where those
 * events go is decided by the sinks the app wires in (console always, an
 * alerting vendor when configured — Sentry today, others can be added without
 * touching a call site). See docs/spec.md — *Operational alerting*.
 */

export type LogLevel = "debug" | "info" | "warn" | "error"

/** Levels in ascending severity, for sinks that filter by threshold. */
export const LOG_LEVELS: readonly LogLevel[] = ["debug", "info", "warn", "error"]

export function levelAtLeast(level: LogLevel, threshold: LogLevel): boolean {
  return LOG_LEVELS.indexOf(level) >= LOG_LEVELS.indexOf(threshold)
}

export interface LogEvent {
  /**
   * Which part of the product spoke — a short slug like "ingest" or
   * "pipeline", fixed when the logger is created. Every event carries one: an
   * alert should say where to look before anything is opened.
   */
  area: string
  level: LogLevel
  message: string
  /** The thrown value, when the event reports one. */
  error?: unknown
  /**
   * Structured details — identifiers, counts, stage names. Ids and numbers
   * only: events leave the building through vendor sinks, so never put a
   * user's name, email, or the contents of their scans in here.
   */
  context: Record<string, unknown>
}

/**
 * Where events go. A sink must not throw — a broken alerting vendor must never
 * become the outage it exists to report — but {@link createLogger} guards anyway.
 */
export interface LogSink {
  log(event: LogEvent): void
}

export interface Logger {
  debug(message: string, context?: Record<string, unknown>): void
  info(message: string, context?: Record<string, unknown>): void
  warn(message: string, context?: Record<string, unknown>): void
  /** `error` takes the thrown value so sinks can keep its stack trace. */
  error(message: string, error?: unknown, context?: Record<string, unknown>): void
  /** A child logger whose events all carry `context` (e.g. the note-set id). */
  with(context: Record<string, unknown>): Logger
}
