import { describe, it, expect, vi, afterEach } from "vitest"
import { computeFanoutWidth, fanOutClaims, getFanoutUrl, pokeClaim, warmWorkers } from "./ingest-fanout.js"

describe("computeFanoutWidth", () => {
  // Explicit args (maxFleet=8, pagesPerMachine=10) so the test is independent
  // of process.env defaults.
  const width = (pending: number) => computeFanoutWidth(pending, 8, 10)

  it("fires no claims when the queue is empty", () => {
    expect(width(0)).toBe(0)
    expect(width(-5)).toBe(0)
  })

  it("uses at least one drainer for any pending work", () => {
    expect(width(1)).toBe(1)
    expect(width(10)).toBe(1)
  })

  it("scales up by ceil(pending / pagesPerMachine)", () => {
    expect(width(11)).toBe(2)
    expect(width(20)).toBe(2)
    expect(width(21)).toBe(3)
  })

  it("clamps at maxFleet so we never fire more than the worker pool", () => {
    expect(width(80)).toBe(8)
    expect(width(800)).toBe(8)
  })

  it("guards against zero/negative tuning values", () => {
    expect(computeFanoutWidth(50, 0, 0)).toBe(1)
    expect(computeFanoutWidth(50, -1, -1)).toBe(1)
  })
})

describe("getFanoutUrl", () => {
  const original = process.env.CLAIM_FANOUT_URL
  afterEach(() => {
    if (original === undefined) delete process.env.CLAIM_FANOUT_URL
    else process.env.CLAIM_FANOUT_URL = original
  })

  it("is null in dev (env unset or blank) → in-process drain", () => {
    delete process.env.CLAIM_FANOUT_URL
    expect(getFanoutUrl()).toBeNull()
    process.env.CLAIM_FANOUT_URL = "   "
    expect(getFanoutUrl()).toBeNull()
  })

  it("returns the worker address with any trailing slash stripped", () => {
    process.env.CLAIM_FANOUT_URL = "http://notegruva.flycast:8080/"
    expect(getFanoutUrl()).toBe("http://notegruva.flycast:8080")
  })
})

describe("fanOutClaims", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("fires N POSTs to the worker claim endpoint with the noteSetId body", () => {
    const fetchMock = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response(null)))
    vi.stubGlobal("fetch", fetchMock)

    fanOutClaims("http://notegruva.flycast:8080", "ns-1", 3)

    expect(fetchMock).toHaveBeenCalledTimes(3)
    for (const call of fetchMock.mock.calls) {
      const [url, init] = call as [string, RequestInit]
      expect(url).toBe("http://notegruva.flycast:8080/api/ingest/claim")
      expect(init.method).toBe("POST")
      expect(init.body).toBe(JSON.stringify({ noteSetId: "ns-1" }))
    }
  })

  it("swallows fetch rejections so a dropped poke never throws", () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("unreachable"))))
    expect(() => fanOutClaims("http://w.flycast:8080", "ns-2", 2)).not.toThrow()
  })
})

describe("warmWorkers", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("fires N warm pokes (no noteSetId, no drain) at the claim endpoint", () => {
    const fetchMock = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response(null)))
    vi.stubGlobal("fetch", fetchMock)

    warmWorkers("http://notegruva.flycast:8080", 4)

    expect(fetchMock).toHaveBeenCalledTimes(4)
    for (const call of fetchMock.mock.calls) {
      const [url, init] = call as [string, RequestInit]
      expect(url).toBe("http://notegruva.flycast:8080/api/ingest/claim")
      expect(init.method).toBe("POST")
      expect(init.body).toBe(JSON.stringify({ warm: true }))
    }
  })

  it("swallows fetch rejections so a missed warm never throws", () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("unreachable"))))
    expect(() => warmWorkers("http://w.flycast:8080", 2)).not.toThrow()
  })
})

describe("pokeClaim", () => {
  afterEach(() => vi.unstubAllGlobals())
  const answer = (fetchFn: () => Promise<Response>) => {
    vi.stubGlobal("fetch", vi.fn(fetchFn))
    return pokeClaim("http://worker:8080", "set-1")
  }

  it("says whether a worker took the poke", async () => {
    expect(await answer(async () => Response.json({ status: "idle" }))).toBe(true)
    // A worker that is stopping answers 503 and takes nothing.
    expect(await answer(async () => Response.json({ status: "shutting-down" }, { status: 503 }))).toBe(false)
    expect(await answer(async () => Promise.reject(new Error("other side closed")))).toBe(false)
  })
})
