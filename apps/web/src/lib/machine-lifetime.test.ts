import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { maxLifetimeMs, startMachineLifetime } from "./machine-lifetime"

const HOUR = 3_600_000

describe("machine lifetime", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(["worker", "sync"])("stops a %s machine that ran its time, once", (group) => {
    const stop = vi.fn()
    startMachineLifetime({ FLY_PROCESS_GROUP: group }, stop)
    vi.advanceTimersByTime(4.75 * HOUR - 1)
    expect(stop).not.toHaveBeenCalled()
    vi.advanceTimersByTime(24 * HOUR)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it.each(["web", undefined])("leaves %s alone", (group) => {
    const stop = vi.fn()
    startMachineLifetime({ FLY_PROCESS_GROUP: group }, stop)
    vi.advanceTimersByTime(48 * HOUR)
    expect(stop).not.toHaveBeenCalled()
  })

  it("is after a worker's own limit and before the cost watch's", () => {
    const limit = maxLifetimeMs({ FLY_PROCESS_GROUP: "worker" })
    expect(limit).toBeGreaterThan(4.5 * HOUR)
    expect(limit).toBeLessThan(5 * HOUR)
  })

  it("takes another limit from the environment, and ignores one that is no number", () => {
    expect(maxLifetimeMs({ FLY_PROCESS_GROUP: "sync", MACHINE_MAX_UPTIME_MS: "1000" })).toBe(1000)
    expect(maxLifetimeMs({ FLY_PROCESS_GROUP: "sync", MACHINE_MAX_UPTIME_MS: "soon" })).toBe(4.75 * HOUR)
    expect(maxLifetimeMs({ FLY_PROCESS_GROUP: "sync", MACHINE_MAX_UPTIME_MS: "-5" })).toBe(4.75 * HOUR)
    // Past what setTimeout takes it would fire at once.
    expect(maxLifetimeMs({ FLY_PROCESS_GROUP: "sync", MACHINE_MAX_UPTIME_MS: "1e12" })).toBe(2 ** 31 - 1)
  })
})
