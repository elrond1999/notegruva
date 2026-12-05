import type { MetricsSink, TimingEvent } from "../types.js"

/** Logs each event as a single JSON line. Useful for local dev and tests. */
export class ConsoleMetricsSink implements MetricsSink {
  record(event: TimingEvent): void {
    console.log(`[metrics] ${JSON.stringify(event)}`)
  }
}
