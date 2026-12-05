import { describe, it, expect } from "vitest"
import { createDrainRunner } from "./drain-runner.js"
import type { DrainCounts } from "./drain-runner.js"

/** A drain we finish by hand, recording every call and how many ran at once. */
function controllableDrain() {
  const calls: Array<{ noteSetId: string; batchSize?: number }> = []
  const pending: Array<() => void> = []
  let running = 0
  let maxRunning = 0
  const drain = async (noteSetId: string, batchSize?: number): Promise<DrainCounts> => {
    calls.push({ noteSetId, batchSize })
    running++
    maxRunning = Math.max(maxRunning, running)
    await new Promise<void>((resolve) => pending.push(resolve))
    running--
    return { claimed: 1, failed: 0 }
  }
  const finishNext = async () => {
    pending.shift()?.()
    // Let the runner's loop move on to its next await.
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { drain, calls, finishNext, maxRunning: () => maxRunning }
}

describe("createDrainRunner", () => {
  it("drains a note set and returns its counts", async () => {
    const runner = createDrainRunner(async () => ({ claimed: 3, failed: 1 }))
    expect(await runner.request("a")).toEqual({ status: "drained", counts: { claimed: 3, failed: 1 } })
    expect(runner.isRunning()).toBe(false)
  })

  it("never runs two drains at once, and answers a second claim at once", async () => {
    const d = controllableDrain()
    const runner = createDrainRunner(d.drain)

    const first = runner.request("a")
    expect(runner.isRunning()).toBe(true)
    expect(await runner.request("a")).toEqual({ status: "queued" })
    expect(await runner.request("b")).toEqual({ status: "queued" })
    expect(d.calls.map((c) => c.noteSetId)).toEqual(["a"])

    await d.finishNext()
    await d.finishNext()
    expect(await first).toEqual({ status: "drained", counts: { claimed: 1, failed: 0 } })
    expect(d.maxRunning()).toBe(1)
  })

  it("drains queued note sets after the current one, once each, in arrival order", async () => {
    const d = controllableDrain()
    const runner = createDrainRunner(d.drain)

    const first = runner.request("a")
    await runner.request("b", 2)
    await runner.request("c")
    await runner.request("b")
    await runner.request("a")

    await d.finishNext()
    await d.finishNext()
    await d.finishNext()
    await first
    expect(d.calls).toEqual([
      { noteSetId: "a", batchSize: undefined },
      { noteSetId: "b", batchSize: 2 },
      { noteSetId: "c", batchSize: undefined },
    ])
    expect(runner.isRunning()).toBe(false)
  })

  it("leaves queued note sets when the machine is stopping", async () => {
    const d = controllableDrain()
    let stopping = false
    const runner = createDrainRunner(d.drain, { shouldStop: () => stopping })

    const first = runner.request("a")
    await runner.request("b")
    stopping = true
    await d.finishNext()
    await first
    expect(d.calls.map((c) => c.noteSetId)).toEqual(["a"])
  })

  it("keeps going when one drain throws, and a later claim starts a fresh loop", async () => {
    const seen: string[] = []
    const runner = createDrainRunner(async (id) => {
      seen.push(id)
      if (id === "a") throw new Error("db down")
      return { claimed: 2, failed: 0 }
    })

    expect(await runner.request("a")).toEqual({ status: "drained", counts: { claimed: 0, failed: 0 } })
    expect(await runner.request("b")).toEqual({ status: "drained", counts: { claimed: 2, failed: 0 } })
    expect(seen).toEqual(["a", "b"])
  })
})
