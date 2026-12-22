import { describe, it, expect, vi } from "vitest"
import { WAKE_RETRY_MS, WORKER_BOOT_MS, wakeForReadyCheck } from "./ready-check-wake.js"
import type { EnsureWorkersResult } from "./fleet-scale.js"

const running: EnsureWorkersResult = { status: "started", running: 1, started: 0, failed: 0 }
const startedOne: EnsureWorkersResult = { status: "started", running: 0, started: 1, failed: 0 }

function setup(fleet: EnsureWorkersResult[] | null, pokes: boolean[]) {
  const steps: string[] = []
  const ensureWorkers = fleet && vi.fn(async () => {
    steps.push("ensure")
    return fleet.shift() ?? running
  })
  const poke = vi.fn(async () => {
    steps.push("poke")
    return pokes.shift() ?? false
  })
  const sleep = vi.fn(async (ms: number) => {
    steps.push(`sleep ${ms}`)
  })
  return { deps: { ensureWorkers, poke, sleep }, steps, poke }
}

describe("wakeForReadyCheck", () => {
  it("pokes a running worker at once", async () => {
    const t = setup([running], [true])
    expect(await wakeForReadyCheck("set", t.deps)).toBe(true)
    expect(t.steps).toEqual(["ensure", "poke"])
    expect(t.poke).toHaveBeenCalledWith("set")
  })

  it("starts a worker when none runs, and pokes it once it is up", async () => {
    const t = setup([startedOne], [true])
    expect(await wakeForReadyCheck("set", t.deps)).toBe(true)
    expect(t.steps).toEqual(["ensure", `sleep ${WORKER_BOOT_MS}`, "poke"])
  })

  it("tries again when the poke got lost, late enough to start a worker", async () => {
    const t = setup([running, running], [false, true])
    expect(await wakeForReadyCheck("set", t.deps)).toBe(true)
    expect(t.steps).toEqual(["ensure", "poke", `sleep ${WAKE_RETRY_MS}`, "ensure", "poke"])
  })

  it("still pokes when another kick is already starting workers, or the API is down", async () => {
    for (const fleet of [
      { status: "skipped", reason: "in-flight" } as const,
      { status: "failed", error: "HTTP 500" } as const,
    ]) {
      const t = setup([fleet], [true])
      expect(await wakeForReadyCheck("set", t.deps)).toBe(true)
      expect(t.steps).toEqual(["ensure", "poke"])
    }
  })

  it("works by pokes alone without the Machines API", async () => {
    const t = setup(null, [true])
    expect(await wakeForReadyCheck("set", t.deps)).toBe(true)
    expect(t.steps).toEqual(["poke"])
  })

  it("gives up after the second try and leaves the set to the next worker", async () => {
    const t = setup([running, running], [false, false])
    expect(await wakeForReadyCheck("set", t.deps)).toBe(false)
    expect(t.poke).toHaveBeenCalledTimes(2)
  })
})
