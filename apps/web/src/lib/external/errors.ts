/**
 * Structured ingest errors. Callers branch on these classes to render the
 * right toast / banner. The sink fills in `debug` when a sync or portal read
 * fails (`debug-bundle.ts`): where it was and the id of the stored bundle
 * (trace, screenshot, page tree), so a failure caused by a portal UI change
 * can be fixed without re-running it. See
 * `docs/specs/third-party-ingest-styreportalen.md#debugging-a-failed-sync`.
 */
import type { SyncDebugInfo } from "./debug-bundle"

export class ExternalIngestError extends Error {
  readonly code: string
  /** Set by the sink after the error is thrown, never by the thrower. */
  debug?: SyncDebugInfo

  constructor(code: string, message: string) {
    super(message)
    this.name = "ExternalIngestError"
    this.code = code
  }
}

export class SessionExpiredError extends ExternalIngestError {
  constructor(message = "Session expired") {
    super("SESSION_EXPIRED", message)
    this.name = "SessionExpiredError"
  }
}

export class RemoteValidationError extends ExternalIngestError {
  /** Field name the portal flagged, when scrapable. */
  readonly field?: string
  constructor(message: string, field?: string) {
    super("REMOTE_VALIDATION", message)
    this.name = "RemoteValidationError"
    this.field = field
  }
}

export class UploadFailedError extends ExternalIngestError {
  constructor(message: string) {
    super("UPLOAD_FAILED", message)
    this.name = "UploadFailedError"
  }
}

export class RemoteRateLimitError extends ExternalIngestError {
  constructor(message = "Portal asked us to back off") {
    super("REMOTE_RATE_LIMIT", message)
    this.name = "RemoteRateLimitError"
  }
}

export class IngestAbortedError extends ExternalIngestError {
  constructor(message = "Ingest aborted") {
    super("INGEST_ABORTED", message)
    this.name = "IngestAbortedError"
  }
}

export class UnexpectedRemoteShapeError extends ExternalIngestError {
  constructor(message: string) {
    super("UNEXPECTED_REMOTE_SHAPE", message)
    this.name = "UnexpectedRemoteShapeError"
  }
}

/**
 * The sync reported no step for too long (`stallMs` in `sync-queue.ts`):
 * something in it hangs with no time limit of its own. The queue throws this,
 * not the sink, and stops the run so the set and the org's queue are free.
 */
export class SyncStalledError extends ExternalIngestError {
  constructor(message: string) {
    super("STALLED", message)
    this.name = "SyncStalledError"
  }
}

/**
 * The portal's voice list looks paged, so we may not see all of it. Creating
 * voices from a partial list risks duplicates, so voice creation stops.
 */
export class VoiceListIncompleteError extends ExternalIngestError {
  constructor(message: string) {
    super("VOICE_LIST_INCOMPLETE", message)
    this.name = "VoiceListIncompleteError"
  }
}

/** Throws `IngestAbortedError` if the signal has been triggered. */
export function checkAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new IngestAbortedError()
}
