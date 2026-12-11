import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { execute, maxFleet } = vi.hoisted(() => ({ execute: vi.fn(), maxFleet: vi.fn() }))
vi.mock("@/db/index", () => ({ db: { transaction: (run: (tx: unknown) => unknown) => run({ execute }) } }))
vi.mock("@/lib/ingest-fanout", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/ingest-fanout")>(), maxFleet,
}))

import { ephemeralMachineConfig, getEphemeralFleet } from "./ephemeral-workers.js"

const digest = "sha256:" + "a".repeat(64)
const caller = {
  id: "web-id",
  name: "web",
  state: "started",
  image_ref: { registry: "registry.fly.io", repository: "staging", digest },
  config: { env: { BLOB_PATH_PREFIX: "library", FLY_PROCESS_GROUP: "app", WORKER_IDLE_EXIT_MS: "90000" }, init: { cmd: ["serve"] } },
}

function worker(slot: number, state: string) {
  return {
    ...caller,
    id: `worker-${slot}`,
    name: `notegruva-ocr-${slot}`,
    state,
    config: { metadata: { fly_process_group: "worker", notegruva_ocr_ephemeral: "true" } },
  }
}

describe("temporary OCR workers", () => {
  beforeEach(() => {
    vi.stubEnv("FLY_EPHEMERAL_WORKER_REGION", "fra")
    vi.stubEnv("FLY_APP_NAME", "staging")
    vi.stubEnv("FLY_MACHINE_ID", "web-id")
    vi.stubEnv("MACHINES_API_TOKEN", "FlyV1 sample")
    vi.stubEnv("INGEST_CLAIM_TOKEN", "claim")
    vi.stubEnv("FLY_EPHEMERAL_WORKER_CPU_KIND", undefined)
    vi.stubEnv("FLY_EPHEMERAL_WORKER_CPUS", undefined)
    vi.stubEnv("FLY_EPHEMERAL_WORKER_MEMORY_MB", undefined)
    maxFleet.mockReturnValue(4)
    execute.mockClear()
  })

  afterEach(() => {
    Reflect.deleteProperty(globalThis, Symbol.for("notegruva.ephemeral-workers"))
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it("starts from the app's pinned image with its storage settings and an automatic exit cleanup", () => {
    expect(ephemeralMachineConfig(caller, "fra", "notegruva-ocr-1")).toEqual({
      name: "notegruva-ocr-1",
      region: "fra",
      config: {
        image: `registry.fly.io/staging@${digest}`,
        init: { cmd: ["serve"] },
        env: {
          BLOB_PATH_PREFIX: "library",
          FLY_PROCESS_GROUP: "worker",
          HOSTNAME: "::",
          OCR_CONCURRENCY: "1",
          WORKER_IDLE_EXIT_MS: "90000",
        },
        metadata: { fly_process_group: "worker", notegruva_ocr_ephemeral: "true" },
        guest: { cpu_kind: "performance", cpus: 1, memory_mb: 2048 },
        stop_config: { timeout: "60s" },
        auto_destroy: true,
        restart: { policy: "no" },
      },
    })
  })

  it("uses the deployment's worker size and inherits the app's shutdown settings", () => {
    vi.stubEnv("FLY_EPHEMERAL_WORKER_CPU_KIND", "shared")
    vi.stubEnv("FLY_EPHEMERAL_WORKER_CPUS", "2")
    vi.stubEnv("FLY_EPHEMERAL_WORKER_MEMORY_MB", "3072")
    const stopConfig = { signal: "SIGTERM", timeout: "90s" }
    const app = { ...caller, config: { ...caller.config, stop_config: stopConfig } }

    expect(ephemeralMachineConfig(app, "fra", "notegruva-ocr-1").config).toMatchObject({
      guest: { cpu_kind: "shared", cpus: 2, memory_mb: 3072 },
      stop_config: stopConfig,
    })
  })

  it("uses the configured fleet limit above four workers", async () => {
    maxFleet.mockReturnValue(6)
    const created: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        created.push(JSON.parse(String(init.body)).name)
        return Response.json({})
      }
      return Response.json(address.endsWith("web-id") ? caller : [])
    }))

    expect(await getEphemeralFleet()!.ensure(9)).toMatchObject({ started: 6, failed: 0 })
    expect(created).toEqual([1, 2, 3, 4, 5, 6].map((i) => `notegruva-ocr-${i}`))
  })

  it("serializes provisioning and caps the named slots, accounting for stopped and starting Machines", async () => {
    const created: string[] = []
    const fetchFn = vi.fn(async (address: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        created.push(JSON.parse(String(init.body)).name)
        return Response.json({})
      }
      return Response.json(address.endsWith("web-id")
        ? caller
        : [worker(1, "starting"), worker(2, "stopping"), worker(4, "destroyed")])
    })
    vi.stubGlobal("fetch", fetchFn)
    expect(await getEphemeralFleet()!.ensure(99)).toEqual({
      status: "started", running: 1, started: 2, failed: 1,
    })
    expect(created).toEqual(["notegruva-ocr-3", "notegruva-ocr-4"])
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it("sends analysis requests over IPv6 to a running worker from the scoped fleet", async () => {
    const fetchFn = vi.fn(async (address: string) => Response.json(
      address.startsWith("http://")
        ? {}
        : [{ ...worker(1, "started"), private_ip: "fdaa::10" }],
    ))
    vi.stubGlobal("fetch", fetchFn)
    await getEphemeralFleet()!.poke({ readyOnly: true, noteSetId: "a-set" })
    expect(fetchFn).toHaveBeenLastCalledWith("http://[fdaa::10]:8080/api/ingest/claim", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ readyOnly: true, noteSetId: "a-set" }),
      headers: { "Content-Type": "application/json", "x-ingest-claim-token": "claim" },
    }))
  })

  it("retries a failed create against the latest queue target", async () => {
    vi.useFakeTimers()
    const slots: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (address: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        slots.push(JSON.parse(String(init.body)).name)
        return new Response(null, { status: slots.length === 1 ? 503 : 200 })
      }
      return Response.json(address.endsWith("web-id") ? caller : [])
    }))
    const updatedTarget = vi.fn().mockResolvedValue(1)
    const run = getEphemeralFleet()!.ensureQueued(1, updatedTarget)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await run).toBe(true)
    expect(updatedTarget).toHaveBeenCalledTimes(1)
    expect(slots).toEqual(["notegruva-ocr-1", "notegruva-ocr-1"])
  })
})
