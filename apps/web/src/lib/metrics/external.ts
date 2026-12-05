import { recordTiming } from "@notegruva/telemetry"
import type { IngestProgress } from "@/lib/external/types"
import { machineInfo } from "@/lib/metrics/machine"

/**
 * Cost rows for the external archive sync (docs/spec.md, *Cost telemetry*).
 * The sync runs a Chromium on the `sync` machine for as long as the upload
 * takes, and that machine runs only for the queue (it stops itself when the
 * queue is empty, lib/external/sync-queue.ts), so its wall time is what the
 * sync adds to the Fly bill. Rows name the
 * machine like `worker.page` does, so the cost report can price them.
 */
export const EXTERNAL_SYNC_STAGE = "external.sync"
export const EXTERNAL_VOICES_STAGE = "external.voices"

export type ExternalSyncOutcome = "done" | "failed" | "aborted"

/**
 * Time spent in each sync step, from the sink's progress events. A step lasts
 * until the next different step starts; a repeat of the same step (one event
 * per uploaded file) does not restart it.
 */
export class SyncStepClock {
  private readonly totals: Record<string, number> = {}
  private current: string | null = null
  private since: number
  /** Largest `total` seen on an `upload` event: the files sent this sync. */
  uploadedFiles = 0

  constructor(private readonly now: () => number = () => performance.now()) {
    this.since = now()
  }

  onProgress(progress: IngestProgress): void {
    if (progress.step === "upload" && progress.total) {
      this.uploadedFiles = Math.max(this.uploadedFiles, progress.total)
    }
    if (progress.step === this.current) return
    this.stop()
    this.current = progress.step
  }

  /** Close the running step. Safe to call more than once. */
  stop(): Record<string, number> {
    const t = this.now()
    if (this.current) {
      this.totals[this.current] = (this.totals[this.current] ?? 0) + Math.round(t - this.since)
      this.current = null
    }
    this.since = t
    return { ...this.totals }
  }
}

export function recordExternalSync(input: {
  noteSetId: string
  portal: string
  durationMs: number
  outcome: ExternalSyncOutcome
  errorCode?: string
  files: number
  bytes: number
  clock: SyncStepClock
  warnings?: number
}): void {
  recordTiming({
    stage: EXTERNAL_SYNC_STAGE,
    noteSetId: input.noteSetId,
    durationMs: Math.round(input.durationMs),
    success: input.outcome === "done",
    detail: {
      machine: machineInfo(),
      portal: input.portal,
      outcome: input.outcome,
      ...(input.errorCode ? { error: input.errorCode } : {}),
      files: input.files,
      bytes: input.bytes,
      uploadedFiles: input.clock.uploadedFiles,
      warnings: input.warnings ?? 0,
      stepsMs: input.clock.stop(),
    },
  })
}

/**
 * The check before a sync reads the portal once for every set in it (a bulk
 * upload checks them all in one read), so the row lists the sets and the
 * report splits the time between them. `noteSetId` is set only for a check of
 * one set.
 */
export function recordExternalVoices(input: {
  noteSetIds: string[]
  portal: string
  durationMs: number
  success: boolean
  error?: string
}): void {
  recordTiming({
    stage: EXTERNAL_VOICES_STAGE,
    noteSetId: input.noteSetIds.length === 1 ? input.noteSetIds[0] : undefined,
    durationMs: Math.round(input.durationMs),
    success: input.success,
    detail: {
      machine: machineInfo(),
      portal: input.portal,
      noteSetIds: input.noteSetIds,
      ...(input.error ? { error: input.error } : {}),
    },
  })
}
