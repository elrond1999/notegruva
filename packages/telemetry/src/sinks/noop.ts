import type { MetricsSink, TimingEvent } from "../types.js"

/** Discards all events. The default sink when telemetry is not configured. */
export class NoopMetricsSink implements MetricsSink {
  record(_event: TimingEvent): void {
    // intentionally empty
  }
}
