import { describe, it, expect, beforeEach, vi } from "vitest"
import { __resetBusyForTests, busyState, holdBusy, notePageDone, noteWarmPoke } from "./process-busy.js"

describe("process-busy", () => {
  beforeEach(() => {
    vi.useRealTimers()
    __resetBusyForTests()
  })

  it("counts running work, and a release twice ends it once", () => {
    const a = holdBusy()
    const b = holdBusy()
    expect(busyState().holds).toBe(2)
    a()
    a()
    expect(busyState().holds).toBe(1)
    b()
    expect(busyState().holds).toBe(0)
  })

  it("counts holds as progress, but only a finished page or a warm poke as useful work", () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000)
    __resetBusyForTests()
    vi.setSystemTime(2_000)
    const release = holdBusy()
    vi.setSystemTime(3_000)
    release()
    expect(busyState()).toEqual({ holds: 0, lastProgress: 3_000, lastPageDone: 1_000, lastWarm: 0 })
    vi.setSystemTime(4_000)
    notePageDone()
    expect(busyState()).toMatchObject({ lastProgress: 4_000, lastPageDone: 4_000 })
    vi.setSystemTime(5_000)
    noteWarmPoke()
    expect(busyState()).toEqual({ holds: 0, lastProgress: 4_000, lastPageDone: 4_000, lastWarm: 5_000 })
  })

  it("is shared by every copy of the module (the boot hook and the routes load their own)", async () => {
    const release = holdBusy()
    vi.resetModules()
    const other = await import("./process-busy.js")
    expect(other.busyState().holds).toBe(1)
    release()
    expect(other.busyState().holds).toBe(0)
  })
})
