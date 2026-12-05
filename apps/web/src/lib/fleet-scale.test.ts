import { describe, it, expect, vi } from "vitest"
import { authorizationHeader, createFleetScaler, flyMachinesApi } from "./fleet-scale.js"
import type { MachinesApi, WorkerMachine } from "./fleet-scale.js"

function fakeApi(machines: WorkerMachine[], opts: { failStart?: Set<string>; failList?: boolean } = {}) {
  const started: string[] = []
  const api: MachinesApi = {
    listWorkers: vi.fn(async () => {
      if (opts.failList) throw new Error("boom")
      return machines.map((m) => ({ ...m }))
    }),
    start: vi.fn(async (id: string) => {
      if (opts.failStart?.has(id)) throw new Error(`no ${id}`)
      started.push(id)
    }),
  }
  return { api, started }
}

const stopped = (id: string): WorkerMachine => ({ id, state: "stopped" })
const running = (id: string): WorkerMachine => ({ id, state: "started" })

describe("createFleetScaler", () => {
  it("starts stopped workers until the target runs", async () => {
    const { api, started } = fakeApi([running("a"), stopped("b"), stopped("c"), stopped("d")])
    const ensure = createFleetScaler({ api })
    expect(await ensure(3)).toEqual({ status: "started", running: 1, started: 2, failed: 0 })
    expect(started).toEqual(["b", "c"])
  })

  it("starts nothing when enough workers already run", async () => {
    const { api, started } = fakeApi([running("a"), { id: "b", state: "starting" }, stopped("c")])
    const ensure = createFleetScaler({ api })
    expect(await ensure(2)).toEqual({ status: "started", running: 2, started: 0, failed: 0 })
    expect(started).toEqual([])
  })

  it("starts suspended workers too, and never more than exist", async () => {
    const { api, started } = fakeApi([stopped("a"), { id: "b", state: "suspended" }, { id: "c", state: "destroyed" }])
    const ensure = createFleetScaler({ api })
    await ensure(8)
    expect(started).toEqual(["a", "b"])
  })

  it("does not call the API again within the interval for the same target", async () => {
    let t = 0
    const { api } = fakeApi([stopped("a"), stopped("b")])
    const ensure = createFleetScaler({ api, now: () => t, minIntervalMs: 10_000 })
    await ensure(1)
    t = 5_000
    expect(await ensure(1)).toEqual({ status: "skipped", reason: "throttled" })
    expect(api.listWorkers).toHaveBeenCalledTimes(1)
    t = 10_000
    await ensure(1)
    expect(api.listWorkers).toHaveBeenCalledTimes(2)
  })

  it("calls again within the interval when more workers are wanted", async () => {
    let t = 0
    const { api } = fakeApi([stopped("a"), stopped("b")])
    const ensure = createFleetScaler({ api, now: () => t, minIntervalMs: 10_000 })
    await ensure(1)
    t = 1_000
    await ensure(2)
    expect(api.listWorkers).toHaveBeenCalledTimes(2)
  })

  it("runs a call that arrived during a round as one more round right after", async () => {
    const { api, started } = fakeApi([stopped("a"), stopped("b"), stopped("c")])
    const ensure = createFleetScaler({ api })
    const first = ensure(1)
    expect(await ensure(2)).toEqual({ status: "skipped", reason: "in-flight" })
    expect(await ensure(3)).toEqual({ status: "skipped", reason: "in-flight" })
    await first
    await vi.waitFor(() => expect(api.listWorkers).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(started).toEqual(["a", "a", "b", "c"]))
  })

  it("does not throttle a round that came up short", async () => {
    const t = 0
    const { api } = fakeApi([running("a"), { id: "b", state: "stopping" }])
    const ensure = createFleetScaler({ api, now: () => t, minIntervalMs: 10_000 })
    expect(await ensure(2)).toEqual({ status: "started", running: 1, started: 0, failed: 0 })
    await ensure(2)
    expect(api.listWorkers).toHaveBeenCalledTimes(2)
  })

  it("reports a failed list and lets the next call try again at once", async () => {
    const { api } = fakeApi([], { failList: true })
    const ensure = createFleetScaler({ api, now: () => 0 })
    expect(await ensure(2)).toEqual({ status: "failed", error: "boom" })
    expect(await ensure(2)).toEqual({ status: "failed", error: "boom" })
  })

  it("counts workers that would not start", async () => {
    const { api, started } = fakeApi([stopped("a"), stopped("b")], { failStart: new Set(["a"]) })
    const ensure = createFleetScaler({ api })
    expect(await ensure(2)).toEqual({ status: "started", running: 0, started: 1, failed: 1 })
    expect(started).toEqual(["b"])
  })

  it("does nothing for a zero target", async () => {
    const { api } = fakeApi([stopped("a")])
    const ensure = createFleetScaler({ api })
    expect(await ensure(0)).toEqual({ status: "skipped", reason: "no-target" })
    expect(api.listWorkers).not.toHaveBeenCalled()
  })
})

describe("authorizationHeader", () => {
  it("sends a deploy token as is and anything else as a bearer token", () => {
    expect(authorizationHeader("FlyV1 fm2_abc")).toBe("FlyV1 fm2_abc")
    expect(authorizationHeader("abc")).toBe("Bearer abc")
  })
})

describe("flyMachinesApi", () => {
  it("lists only the worker group and starts by id", async () => {
    const calls: { url: string; method: string; auth: string | null }[] = []
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input)
      calls.push({ url, method: init?.method ?? "GET", auth: new Headers(init?.headers).get("Authorization") })
      if (url.endsWith("/start")) return new Response("{}", { status: 200 })
      return Response.json([
        { id: "w1", state: "stopped", config: { metadata: { fly_process_group: "worker" } } },
        { id: "web1", state: "started", config: { metadata: { fly_process_group: "web" } } },
        { id: "bad" },
      ])
    }
    const api = flyMachinesApi("notegruva", "FlyV1 tok", fetchFn)
    expect(await api.listWorkers()).toEqual([{ id: "w1", state: "stopped" }])
    await api.start("w1")
    expect(calls).toEqual([
      {
        url: "https://api.machines.dev/v1/apps/notegruva/machines?metadata.fly_process_group=worker",
        method: "GET",
        auth: "FlyV1 tok",
      },
      { url: "https://api.machines.dev/v1/apps/notegruva/machines/w1/start", method: "POST", auth: "FlyV1 tok" },
    ])
  })

  it("throws on an HTTP error", async () => {
    const fetchFn: typeof fetch = async () => new Response("no", { status: 401 })
    await expect(flyMachinesApi("a", "t", fetchFn).listWorkers()).rejects.toThrow("HTTP 401")
    await expect(flyMachinesApi("a", "t", fetchFn).start("x")).rejects.toThrow("HTTP 401")
  })
})
