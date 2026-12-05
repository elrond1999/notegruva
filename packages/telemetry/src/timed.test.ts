import { afterEach, describe, expect, it } from "vitest"
import type { MetricsSink, TimingEvent } from "./types.js"
import { resetMetricsSink, setMetricsSink } from "./registry.js"
import { recordTiming, timed } from "./timed.js"

class CapturingSink implements MetricsSink {
  events: TimingEvent[] = []
  record(event: TimingEvent): void {
    this.events.push(event)
  }
}

afterEach(() => resetMetricsSink())

describe("timed", () => {
  it("records a successful event and returns the result", async () => {
    const sink = new CapturingSink()
    setMetricsSink(sink)

    const result = await timed({ stage: "extract", fileId: "f1" }, async () => 42)

    expect(result).toBe(42)
    expect(sink.events).toHaveLength(1)
    expect(sink.events[0]).toMatchObject({ stage: "extract", fileId: "f1", success: true })
    expect(sink.events[0].durationMs).toBeGreaterThanOrEqual(0)
    expect(sink.events[0].ts).toBeTypeOf("string")
  })

  it("records a failure event and re-throws", async () => {
    const sink = new CapturingSink()
    setMetricsSink(sink)

    await expect(
      timed({ stage: "ocr.vision" }, async () => {
        throw new Error("boom")
      }),
    ).rejects.toThrow("boom")

    expect(sink.events).toHaveLength(1)
    expect(sink.events[0]).toMatchObject({ stage: "ocr.vision", success: false })
    expect(sink.events[0].detail).toMatchObject({ error: "boom" })
  })

  it("recordTiming never throws even if the sink does", () => {
    setMetricsSink({
      record() {
        throw new Error("sink exploded")
      },
    })
    expect(() => recordTiming({ stage: "x", durationMs: 1, success: true })).not.toThrow()
  })
})
