import { describe, expect, it } from "vitest"
import { SyncStepClock } from "./external"

function fakeClock() {
  let t = 0
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms
    },
  }
}

describe("SyncStepClock", () => {
  it("charges each step until the next different step starts", () => {
    const time = fakeClock()
    const clock = new SyncStepClock(time.now)
    time.advance(500) // before the first step: not charged to any step
    clock.onProgress({ type: "step", step: "rehydrate" })
    time.advance(2000)
    clock.onProgress({ type: "step", step: "upload", fileIndex: 1, total: 3 })
    time.advance(1000)
    clock.onProgress({ type: "step", step: "upload", fileIndex: 2, total: 3 })
    time.advance(1000)
    clock.onProgress({ type: "step", step: "read-back" })
    time.advance(300)
    expect(clock.stop()).toEqual({ rehydrate: 2000, upload: 2000, "read-back": 300 })
    expect(clock.uploadedFiles).toBe(3)
  })

  it("adds up a step that comes back later", () => {
    const time = fakeClock()
    const clock = new SyncStepClock(time.now)
    clock.onProgress({ type: "step", step: "upload", fileIndex: 1, total: 2 })
    time.advance(100)
    clock.onProgress({ type: "step", step: "assign-voices", fileIndex: 1, total: 2 })
    time.advance(60_000)
    clock.onProgress({ type: "step", step: "upload", fileIndex: 2, total: 2 })
    time.advance(200)
    expect(clock.stop()).toEqual({ upload: 300, "assign-voices": 60_000 })
  })

  it("stop is safe to call twice", () => {
    const time = fakeClock()
    const clock = new SyncStepClock(time.now)
    clock.onProgress({ type: "step", step: "upload", total: 2 })
    time.advance(50)
    clock.stop()
    time.advance(50)
    expect(clock.stop()).toEqual({ upload: 50 })
  })
})
