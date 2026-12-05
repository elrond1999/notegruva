import { db } from "@/db/index"
import { stageTimings } from "@/db/schema"
import { createId } from "@/lib/ids"
import type { MetricsSink, TimingEvent } from "@notegruva/telemetry"
import { logger } from "@/lib/log"

const log = logger("metrics")

/**
 * Persists timing events to the `stage_timings` table as an append-only
 * historical record, kept separate from the valuable pipeline data. Inserts
 * are fire-and-forget: the write is not awaited and any failure is logged once
 * to stderr, never propagating into the pipeline (a metrics write must never
 * fail an ingest).
 */
export class DbMetricsSink implements MetricsSink {
  /** Inserts not yet settled, so `flush()` can wait for them at shutdown. */
  private readonly inflight = new Set<Promise<unknown>>()

  record(event: TimingEvent): void {
    const insert = db
      .insert(stageTimings)
      .values({
        id: createId(),
        stage: event.stage,
        noteSetId: event.noteSetId ?? null,
        fileId: event.fileId ?? null,
        pageNumber: event.pageNumber ?? null,
        durationMs: event.durationMs,
        success: event.success,
        detail: event.detail ?? null,
        recordedAt: new Date(event.ts),
      })
      .catch((err: unknown) => {
        log.error("db sink insert failed", err, { stage: event.stage })
      })
      .finally(() => {
        this.inflight.delete(insert)
      })
    this.inflight.add(insert)
  }

  /** Resolve once every insert issued so far has settled. Used by the
   *  shutdown hook so the `machine.life` row survives the process exit. */
  async flush(): Promise<void> {
    await Promise.allSettled([...this.inflight])
  }
}
