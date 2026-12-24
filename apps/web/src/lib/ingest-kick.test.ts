import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const ephemeral = vi.fn(() => false)
const poke = vi.fn(async () => undefined)
vi.mock("@/lib/ephemeral-workers", () => ({ ephemeralWorkerMode: ephemeral, getEphemeralFleet: () => ({ poke }) }))
const fanoutUrl = vi.fn<() => string | null>()
const ensureWorkers = vi.fn(async () => ({ status: "started", running: 1, started: 0, failed: 0 }))
const scaler = vi.fn<() => typeof ensureWorkers | null>()
const checkNoteSetReady = vi.fn()
const wakeForReadyCheck = vi.fn<(noteSetId: string) => Promise<boolean>>(async () => true)
const findWaitingSets = vi.fn<(opts: { only: string[] }) => Promise<{ noteSetId: string }[]>>()
vi.mock("@/db/index", () => ({ db: {} }))
vi.mock("@/lib/storage", () => ({ getStorage: vi.fn() }))
vi.mock("@/lib/ingest-queue", () => ({ drainQueue: vi.fn() }))
vi.mock("@/lib/ingest-fanout", () => ({
  getFanoutUrl: fanoutUrl,
  pokeClaim: vi.fn(),
  computeFanoutWidth: vi.fn(),
  fanOutClaims: vi.fn(),
  maxFleet: vi.fn(),
  warmWorkers: vi.fn(),
}))
vi.mock("@/lib/fleet-scale", () => ({ getFleetScaler: scaler }))
vi.mock("@/lib/note-set-ready", () => ({ checkNoteSetReady }))
vi.mock("@/lib/ready-check-wake", () => ({ wakeForReadyCheck }))
vi.mock("@/lib/waiting-sets", () => ({ findWaitingSets, WAITING_SET_MS: 5_000 }))

const { analyzeWhenStill } = await import("./ingest-kick")

const poked = () => wakeForReadyCheck.mock.calls.map(([id]) => id)

describe("analyzeWhenStill", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    fanoutUrl.mockReturnValue("http://workers")
    scaler.mockReturnValue(ensureWorkers)
    findWaitingSets.mockResolvedValue([])
  })
  afterEach(() => vi.useRealTimers())

  it("checks the sets here after 5 s when there is no worker (dev)", () => {
    fanoutUrl.mockReturnValue(null)
    analyzeWhenStill(["a", "b"], "org")
    expect(checkNoteSetReady.mock.calls).toEqual([
      ["a", "org", 5_000],
      ["b", "org", 5_000],
    ])
  })

  it("wakes a staging worker after the moves settle even without a fanout URL", async () => {
    ephemeral.mockReturnValue(true)
    try {
      fanoutUrl.mockReturnValue(null)
      findWaitingSets.mockResolvedValue([{ noteSetId: "a" }])
      analyzeWhenStill(["a"], "org")
      analyzeWhenStill(["a"], "org")
      expect(checkNoteSetReady).not.toHaveBeenCalled()
      expect(poke).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(5_000)
      expect(poke).toHaveBeenCalledExactlyOnceWith({ readyOnly: true, noteSetId: "a" })
    } finally {
      ephemeral.mockReturnValue(false)
    }
  })

  it("makes sure one worker runs, and pokes no set that a worker took", async () => {
    analyzeWhenStill(["a", "b"], "org")
    expect(ensureWorkers).toHaveBeenCalledExactlyOnceWith(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(findWaitingSets.mock.calls.map(([opts]) => opts.only)).toEqual([["a"], ["b"]])
    expect(poked()).toEqual([])
  })

  it("pokes a set that still waits after 30 s, since every worker may be busy", async () => {
    findWaitingSets.mockImplementation(async ({ only }) => (only[0] === "b" ? [{ noteSetId: "b" }] : []))
    analyzeWhenStill(["a", "b"], "org")
    await vi.advanceTimersByTimeAsync(29_000)
    expect(poked()).toEqual([])
    await vi.advanceTimersByTimeAsync(2_000)
    expect(poked()).toEqual(["b"])
  })

  it("looks once per row of moves", async () => {
    for (let i = 0; i < 4; i++) {
      analyzeWhenStill(["a"], "org")
      await vi.advanceTimersByTimeAsync(3_000)
    }
    await vi.advanceTimersByTimeAsync(60_000)
    expect(findWaitingSets).toHaveBeenCalledTimes(1)
  })

  it("looks after 5 s when nothing but a poke starts a worker", async () => {
    scaler.mockReturnValue(null)
    findWaitingSets.mockResolvedValue([{ noteSetId: "a" }])
    analyzeWhenStill(["a"], "org")
    await vi.advanceTimersByTimeAsync(6_000)
    expect(poked()).toEqual(["a"])
  })

  it("does nothing without sets", () => {
    analyzeWhenStill([], "org")
    expect(ensureWorkers).not.toHaveBeenCalled()
  })
})
