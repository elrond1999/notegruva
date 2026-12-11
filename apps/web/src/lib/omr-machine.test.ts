import { describe, expect, it, vi } from "vitest"
import type { MachinesApi } from "@/lib/fleet-scale"
import { DEFAULT_OMR_APP, ensureOmrMachine, omrApp } from "@/lib/omr-machine"

function api(states: string[], start: (id: string) => Promise<void> = async () => undefined) {
  const started: string[] = []
  const fake: MachinesApi = {
    listWorkers: async () => states.map((state, i) => ({ id: `m${i}`, state })),
    start: async (id) => {
      started.push(id)
      await start(id)
    },
  }
  return { fake, started }
}

describe("ensureOmrMachine", () => {
  it("starts a stopped machine", async () => {
    const { fake, started } = api(["stopped"])
    expect(await ensureOmrMachine(fake)).toBe("started")
    expect(started).toEqual(["m0"])
  })

  it("starts nothing when a machine is up or coming up", async () => {
    for (const state of ["started", "starting"]) {
      const { fake, started } = api(["stopped", state])
      expect(await ensureOmrMachine(fake)).toBe("running")
      expect(started).toEqual([])
    }
  })

  it("says so when there is no token, or no machine to start", async () => {
    expect(await ensureOmrMachine(null)).toBe("no-token")
    expect(await ensureOmrMachine(api([]).fake)).toBe("no-machine")
    expect(await ensureOmrMachine(api(["destroyed"]).fake)).toBe("no-machine")
  })

  it("never throws: the pages stay queued and the sweep tries again", async () => {
    const failing = api(["stopped"], vi.fn(async () => Promise.reject(new Error("Fly answered 500"))))
    expect(await ensureOmrMachine(failing.fake)).toBe("failed")
    const broken: MachinesApi = { listWorkers: async () => Promise.reject(new Error("no network")), start: async () => undefined }
    expect(await ensureOmrMachine(broken)).toBe("failed")
  })
})

describe("omrApp", () => {
  it("is notegruva-omr unless OMR_APP names another", () => {
    expect(omrApp({})).toBe(DEFAULT_OMR_APP)
    expect(omrApp({ OMR_APP: " notegruva-omr-staging " })).toBe("notegruva-omr-staging")
  })
})
