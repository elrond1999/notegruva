import { describe, expect, it } from "vitest"
import { flyUsdPerSecond, OMR_USD_PER_SECOND } from "@/lib/metrics/cost-prices"
import { omrMachine, reportedMs } from "@/lib/metrics/omr"

describe("omrMachine", () => {
  it("keeps what the service says about its machine, and always calls the group omr", () => {
    expect(omrMachine({ id: "148e21", group: "worker", region: "arn", cpus: 2, memoryMb: 4096 })).toEqual({
      id: "148e21",
      group: "omr",
      region: "arn",
      cpus: 2,
      memoryMb: 4096,
    })
  })

  it("falls back to the app's own size for anything missing or odd", () => {
    const fallback = { id: "unknown", group: "omr", region: "unknown", cpus: 2, memoryMb: 4096 }
    expect(omrMachine(undefined)).toEqual(fallback)
    expect(omrMachine("m1")).toEqual(fallback)
    expect(omrMachine({ id: "a b; drop", region: 7, cpus: -1, memoryMb: "big" })).toEqual(fallback)
  })

  it("is priced as a performance machine with 2 vCPUs", () => {
    expect(flyUsdPerSecond(omrMachine({}))).toBe(OMR_USD_PER_SECOND)
    // Half a performance-4x worker with 8 GB: both have 2 GB per vCPU.
    expect(OMR_USD_PER_SECOND * 2).toBeCloseTo(flyUsdPerSecond({ group: "worker", cpus: 4, memoryMb: 8192 }))
  })
})

describe("reportedMs", () => {
  it("takes a duration from 0 to a day and nothing else", () => {
    expect(reportedMs(1234.6)).toBe(1235)
    expect(reportedMs(0)).toBe(0)
    for (const odd of [-1, Number.NaN, Infinity, "12", null, undefined, 86_400_001]) expect(reportedMs(odd)).toBe(0)
  })
})
