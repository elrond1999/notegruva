import { describe, it, expect, vi } from "vitest"
import { claimHoldMs, createClaimHold } from "./claim-hold.js"

const HOLD_MS = 20_000
const POLL_MS = 1_000

/** A worker that is draining, with pages of the set still queued, unless overridden. */
function setup(over: { holdMs?: number; draining?: boolean; shuttingDown?: boolean; queued?: boolean | Error } = {}) {
  const state = { draining: over.draining ?? true, shuttingDown: over.shuttingDown ?? false }
  const sleeps: number[] = []
  /** Runs after each sleep, so a test can change the state mid-hold. */
  const afterSleep: { run: (slept: number) => void } = { run: () => {} }
  const hasQueuedPages = vi.fn(async () => {
    if (over.queued instanceof Error) throw over.queued
    return over.queued ?? true
  })
  const hold = createClaimHold({
    holdMs: over.holdMs ?? HOLD_MS,
    pollMs: POLL_MS,
    isDraining: () => state.draining,
    shuttingDown: () => state.shuttingDown,
    hasQueuedPages,
    sleep: async (ms) => {
      sleeps.push(ms)
      afterSleep.run(sleeps.length)
    },
  })
  const waited = () => sleeps.reduce((sum, ms) => sum + ms, 0)
  return { hold, state, sleeps, waited, afterSleep, hasQueuedPages }
}

describe("createClaimHold", () => {
  it("holds a claim for the full time when the worker is draining and pages of the set wait", async () => {
    const t = setup()
    expect(await t.hold("a")).toBe("held")
    expect(t.waited()).toBe(HOLD_MS)
    expect(t.hasQueuedPages).toHaveBeenCalledWith("a")
  })

  it("never holds longer than the hold time when it is not a multiple of the poll", async () => {
    const t = setup({ holdMs: 2_500 })
    expect(await t.hold("a")).toBe("held")
    expect(t.sleeps).toEqual([1_000, 1_000, 500])
  })

  it("answers at once when the set has nothing queued (a ready-check or recovery poke)", async () => {
    const t = setup({ queued: false })
    expect(await t.hold("a")).toBe("not-held")
    expect(t.sleeps).toEqual([])
  })

  it("answers at once when the queue lookup fails", async () => {
    const t = setup({ queued: new Error("db down") })
    expect(await t.hold("a")).toBe("not-held")
    expect(t.sleeps).toEqual([])
  })

  it("answers at once on a machine that is stopping, without reading the queue", async () => {
    const t = setup({ shuttingDown: true })
    expect(await t.hold("a")).toBe("not-held")
    expect(t.hasQueuedPages).not.toHaveBeenCalled()
  })

  it("answers at once when no drain runs any more", async () => {
    const t = setup({ draining: false })
    expect(await t.hold("a")).toBe("not-held")
    expect(t.hasQueuedPages).not.toHaveBeenCalled()
  })

  it("does nothing when the hold is disabled", async () => {
    const t = setup({ holdMs: 0 })
    expect(await t.hold("a")).toBe("not-held")
    expect(t.hasQueuedPages).not.toHaveBeenCalled()
  })

  it("lets go early when the machine starts to stop", async () => {
    const t = setup()
    t.afterSleep.run = (slept) => {
      if (slept === 3) t.state.shuttingDown = true
    }
    expect(await t.hold("a")).toBe("held")
    expect(t.waited()).toBe(3 * POLL_MS)
  })

  it("lets go early when the drain ends", async () => {
    const t = setup()
    t.afterSleep.run = (slept) => {
      if (slept === 2) t.state.draining = false
    }
    expect(await t.hold("a")).toBe("held")
    expect(t.waited()).toBe(2 * POLL_MS)
  })

  it("holds one claim at a time: a second claim meanwhile answers at once", async () => {
    let release: () => void = () => {}
    const hasQueuedPages = vi.fn(async () => true)
    const hold = createClaimHold({
      holdMs: POLL_MS,
      pollMs: POLL_MS,
      isDraining: () => true,
      shuttingDown: () => false,
      hasQueuedPages,
      sleep: () => new Promise<void>((resolve) => (release = resolve)),
    })
    const first = hold("a")
    expect(await hold("a")).toBe("not-held")
    expect(await hold("b")).toBe("not-held")
    // Let the first reach its sleep, then end it.
    await new Promise((resolve) => setTimeout(resolve, 0))
    release()
    expect(await first).toBe("held")
    expect(hasQueuedPages).toHaveBeenCalledTimes(1)

    // The slot is free again afterwards.
    const next = hold("b")
    await new Promise((resolve) => setTimeout(resolve, 0))
    release()
    expect(await next).toBe("held")
  })
})

describe("claimHoldMs", () => {
  it("defaults to 20 seconds", () => {
    expect(claimHoldMs(undefined)).toBe(20_000)
    expect(claimHoldMs("")).toBe(20_000)
    expect(claimHoldMs("abc")).toBe(20_000)
    expect(claimHoldMs("-5")).toBe(20_000)
  })

  it("takes an override, and 0 disables the hold", () => {
    expect(claimHoldMs("5000")).toBe(5_000)
    expect(claimHoldMs("0")).toBe(0)
  })

  it("never exceeds a minute, far under the kick's 5 minute timeout", () => {
    expect(claimHoldMs("600000")).toBe(60_000)
  })
})
