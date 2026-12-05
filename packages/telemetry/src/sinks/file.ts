import { appendFile, mkdir } from "node:fs/promises"
import { dirname } from "node:path"
import type { MetricsSink, TimingEvent } from "../types.js"

const DEFAULT_PATH = "data/metrics/timings.jsonl"

/**
 * Appends timing events as JSON Lines to a local file — the on-disk "local"
 * implementation of {@link MetricsSink}. Writes are fire-and-forget; the first
 * failure is reported to stderr and subsequent ones are swallowed so metrics
 * never disrupt the pipeline. Path defaults to `data/metrics/timings.jsonl`,
 * overridable via the `METRICS_FILE` env var.
 */
export class FileMetricsSink implements MetricsSink {
  private readonly path: string
  private ensured: Promise<void> | null = null
  private warned = false

  constructor(path = process.env.METRICS_FILE?.trim() || DEFAULT_PATH) {
    this.path = path
  }

  private ensureDir(): Promise<void> {
    let ensured = this.ensured
    if (!ensured) {
      ensured = mkdir(dirname(this.path), { recursive: true }).then(() => {})
      this.ensured = ensured
    }
    return ensured
  }

  record(event: TimingEvent): void {
    void this.ensureDir()
      .then(() => appendFile(this.path, `${JSON.stringify(event)}\n`))
      .catch((err: unknown) => {
        if (!this.warned) {
          this.warned = true
          const msg = err instanceof Error ? err.message : String(err)
          console.error(`[metrics] file sink write failed: ${msg}`)
        }
      })
  }
}
