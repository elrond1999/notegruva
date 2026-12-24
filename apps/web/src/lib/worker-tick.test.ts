import { describe, it, expect, vi } from "vitest"
import { workerTick } from "./worker-tick.js"
import type { WorkerTickDeps } from "./worker-tick.js"
import type { BusyState } from "./process-busy.js"

const NOW = 1_000_000_000
const IDLE_EXIT_MS = 120_000
const STALL_EXIT_MS = 1_800_000
const UPTIME_ALERT_MS = 2 * 3_600_000
const MAX_UPTIME_MS = 4 * 3_600_000

/** A worker as of `NOW`, with no work and nothing queued, unless overridden. */
function setup(over: {
  running?: boolean
  busy?: Partial<BusyState>
  queued?: string[] | Error
  waiting?: number | Error
  shuttingDown?: boolean
  uptimeMs?: number
} = {}) {
  const longRun = vi.fn()
  const request = vi.fn(async () => ({ status: "queued" as const }))
  const stop = vi.fn()
  const findQueued = vi.fn(async () => {
    if (over.queued instanceof Error) throw over.queued
    return over.queued ?? []
  })
  const startWaiting = vi.fn(async () => {
    if (over.waiting instanceof Error) throw over.waiting
    return over.waiting ?? 0
  })
  const busy: BusyState = { holds: 0, lastProgress: NOW, lastPageDone: NOW, lastWarm: 0, ...over.busy }
  const deps: WorkerTickDeps = {
    runner: { request, isRunning: () => over.running ?? false },
    findQueued,
    startWaiting,
    busy: () => busy,
    shuttingDown: () => over.shuttingDown ?? false,
    stop,
    now: () => NOW,
    idleExitMs: IDLE_EXIT_MS,
    stallExitMs: STALL_EXIT_MS,
    uptimeMs: () => over.uptimeMs ?? 60_000,
    uptimeAlertMs: UPTIME_ALERT_MS,
    maxUptimeMs: MAX_UPTIME_MS,
    longRun,
  }
  return { deps, request, stop, findQueued, startWaiting, longRun }
}

describe("workerTick", () => {
  it("drains every note set with queued pages, oldest first", async () => {
    const t = setup({ queued: ["a", "b", "c"] })
    expect(await workerTick(t.deps)).toBe("draining")
    expect(t.request.mock.calls.map((c: unknown[]) => c[0])).toEqual(["a", "b", "c"])
    expect(t.stop).not.toHaveBeenCalled()
  })

  it("takes queued pages even right after boot, with no claim (a worker restarted after an OOM)", async () => {
    const t = setup({ queued: ["a"] })
    expect(await workerTick(t.deps)).toBe("draining")
    expect(t.request).toHaveBeenCalledWith("a")
  })

  it("stays up while idle for less than the idle window", async () => {
    const t = setup({ busy: { lastPageDone: NOW - IDLE_EXIT_MS + 1 } })
    expect(await workerTick(t.deps)).toBe("idle")
    expect(t.stop).not.toHaveBeenCalled()
  })

  it("stops itself once nothing was queued for the idle window", async () => {
    const t = setup({ busy: { lastPageDone: NOW - IDLE_EXIT_MS } })
    expect(await workerTick(t.deps)).toEqual({ stopped: "idle" })
    expect(t.stop).toHaveBeenCalledWith("idle")
  })

  it("stays up while warm pokes keep coming (an upload in flight)", async () => {
    const t = setup({ busy: { lastPageDone: NOW - 10 * IDLE_EXIT_MS, lastWarm: NOW - 5_000 } })
    expect(await workerTick(t.deps)).toBe("idle")
    expect(t.stop).not.toHaveBeenCalled()
  })

  it("stops even when short work just ended, if no page finished for the idle window", async () => {
    // A recovery-sweep poke every minute runs a ready-check that finds nothing:
    // its hold ends (fresh lastProgress), but that must not keep the machine up.
    const t = setup({ busy: { lastProgress: NOW - 1_000, lastPageDone: NOW - IDLE_EXIT_MS } })
    expect(await workerTick(t.deps)).toEqual({ stopped: "idle" })
  })

  it("does not look at the queue while working", async () => {
    const t = setup({ busy: { holds: 1 }, queued: ["a"] })
    expect(await workerTick(t.deps)).toBe("busy")
    expect(t.findQueued).not.toHaveBeenCalled()
    expect(t.request).not.toHaveBeenCalled()
  })

  it("counts a running drain as work, even between two note sets", async () => {
    const t = setup({ running: true, busy: { holds: 0, lastPageDone: NOW - 10 * IDLE_EXIT_MS } })
    expect(await workerTick(t.deps)).toBe("busy")
    expect(t.stop).not.toHaveBeenCalled()
  })

  it("stops itself when its work made no progress for the stall window", async () => {
    const t = setup({ busy: { holds: 1, lastProgress: NOW - STALL_EXIT_MS - 1 } })
    expect(await workerTick(t.deps)).toEqual({ stopped: "stalled" })
    expect(t.stop).toHaveBeenCalledWith("stalled")
  })

  it("does not let warm pokes hide stuck work", async () => {
    const t = setup({ busy: { holds: 1, lastProgress: NOW - STALL_EXIT_MS - 1, lastWarm: NOW } })
    expect(await workerTick(t.deps)).toEqual({ stopped: "stalled" })
  })

  it("treats a failed queue lookup as an empty queue, so a dead database cannot keep it running", async () => {
    const idle = setup({ queued: new Error("db down"), busy: { lastPageDone: NOW - IDLE_EXIT_MS } })
    expect(await workerTick(idle.deps)).toEqual({ stopped: "idle" })

    const fresh = setup({ queued: new Error("db down") })
    expect(await workerTick(fresh.deps)).toBe("idle")
  })

  it("does nothing on a stopping machine", async () => {
    const t = setup({ shuttingDown: true, queued: ["a"], busy: { lastPageDone: 0 } })
    expect(await workerTick(t.deps)).toBe("shutting-down")
    expect(t.findQueued).not.toHaveBeenCalled()
    expect(t.stop).not.toHaveBeenCalled()
  })

  it("starts sets that wait for their analysis when no page is queued, before it stops", async () => {
    const t = setup({ waiting: 2, busy: { lastPageDone: NOW - IDLE_EXIT_MS } })
    expect(await workerTick(t.deps)).toBe("draining")
    expect(t.stop).not.toHaveBeenCalled()
  })

  it("takes queued pages first", async () => {
    const t = setup({ queued: ["a"], waiting: 1 })
    await workerTick(t.deps)
    expect(t.startWaiting).not.toHaveBeenCalled()
  })

  it("still stops when the look for waiting sets fails", async () => {
    const t = setup({ waiting: new Error("db down"), busy: { lastPageDone: NOW - IDLE_EXIT_MS } })
    expect(await workerTick(t.deps)).toEqual({ stopped: "idle" })
  })

  describe("cost bounds", () => {
    it("does not report a worker that has run for minutes", async () => {
      const t = setup({ uptimeMs: UPTIME_ALERT_MS - 1, queued: ["a"] })
      expect(await workerTick(t.deps)).toBe("draining")
      expect(t.longRun).not.toHaveBeenCalled()
    })

    it("reports a worker that has run for hours, and keeps it working", async () => {
      const t = setup({ uptimeMs: UPTIME_ALERT_MS, queued: ["a"] })
      expect(await workerTick(t.deps)).toBe("draining")
      expect(t.longRun).toHaveBeenCalledWith(UPTIME_ALERT_MS)
      expect(t.stop).not.toHaveBeenCalled()
    })

    it("stops a worker at its maximum uptime, even in the middle of work", async () => {
      const t = setup({ uptimeMs: MAX_UPTIME_MS, busy: { holds: 1 } })
      expect(await workerTick(t.deps)).toEqual({ stopped: "max-uptime" })
      expect(t.stop).toHaveBeenCalledWith("max-uptime")
      expect(t.findQueued).not.toHaveBeenCalled()
    })
  })
})

it("takes Homr before idle exit, after OCR, and never while busy", async () => {
  const tryHomr = vi.fn(async () => true)
  const idle = setup({ busy: { lastPageDone: 0 } })
  expect(await workerTick({ ...idle.deps, tryHomr })).toBe("draining")
  expect(idle.stop).not.toHaveBeenCalled()
  const ocr = setup({ queued: ["a"] })
  expect(await workerTick({ ...ocr.deps, tryHomr })).toBe("draining")
  expect(await workerTick({ ...setup({ running: true }).deps, tryHomr })).toBe("busy")
  expect(tryHomr).toHaveBeenCalledOnce()
  })

it("runs downloads on idle workers after queued pages and before stopping", async () => {
  const runExport = vi.fn(async () => true)
  const active = setup({ queued: ["a"] })
  await workerTick({ ...active.deps, runExport })
  expect(runExport).not.toHaveBeenCalled()
  const idle = setup({ busy: { lastPageDone: 0, lastWarm: 0 } })
  expect(await workerTick({ ...idle.deps, runExport })).toBe("draining")
  expect(runExport).toHaveBeenCalledOnce()
  expect(idle.stop).not.toHaveBeenCalled()
})
