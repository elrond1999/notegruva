import { afterEach, describe, expect, it } from "vitest"
import type { MetricsSink, TimingEvent } from "./types.js"
import { getMetricsSink, registerMetricsSink, resetMetricsSink, setMetricsSink } from "./registry.js"

class CapturingSink implements MetricsSink {
  events: TimingEvent[] = []
  record(event: TimingEvent): void {
    this.events.push(event)
  }
}

afterEach(() => {
  resetMetricsSink()
  delete process.env.METRICS_SINK
})

describe("metrics-sink registry", () => {
  it("defaults to a no-op sink that swallows events", () => {
    const sink = getMetricsSink()
    expect(() => sink.record({ stage: "x", durationMs: 1, success: true, ts: "now" })).not.toThrow()
  })

  it("setMetricsSink overrides env selection", () => {
    process.env.METRICS_SINK = "console"
    const capturing = new CapturingSink()
    setMetricsSink(capturing)
    const event: TimingEvent = { stage: "orient", durationMs: 5, success: true, ts: "now" }
    getMetricsSink().record(event)
    expect(capturing.events).toEqual([event])
  })

  it("resolves a registered factory by METRICS_SINK name", () => {
    const capturing = new CapturingSink()
    registerMetricsSink("capture", () => capturing)
    process.env.METRICS_SINK = "capture"
    expect(getMetricsSink()).toBe(capturing)
  })

  it("falls back to the default sink for an unknown name", () => {
    process.env.METRICS_SINK = "does-not-exist"
    expect(() => getMetricsSink().record({ stage: "x", durationMs: 1, success: true, ts: "now" })).not.toThrow()
  })

  it("stores the active sink on the global symbol so a second module copy shares it", () => {
    // The cross-instance fix: a separate bundled copy of this module reads the
    // same Symbol.for() slot on globalThis, so it sees the installed sink rather
    // than its own Noop default. Assert the install lands there.
    const capturing = new CapturingSink()
    setMetricsSink(capturing)
    const slot = (globalThis as Record<symbol, unknown>)[
      Symbol.for("@notegruva/telemetry#activeSink")
    ]
    expect(slot).toBe(capturing)
    // ...and a fresh resolve (as a second copy would do) returns it.
    expect(getMetricsSink()).toBe(capturing)
  })
})
