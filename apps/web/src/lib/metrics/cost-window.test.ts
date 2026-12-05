import { describe, expect, it } from "vitest"
import { dayRangeWindow, daysIn, lastDaysWindow, monthsSince, monthWindow, osloDay, osloMonth } from "@/lib/metrics/cost-window"

const now = new Date("2026-11-24T12:00:00Z")
const iso = (w: ReturnType<typeof dayRangeWindow>) => ("error" in w ? w.error : [w.from.toISOString(), w.to.toISOString()])

describe("monthWindow", () => {
  it("is the Norwegian month, across the clock change", () => {
    const w = monthWindow("2026-10", now)
    expect(iso(w)).toEqual(["2026-09-30T22:00:00.000Z", "2026-10-31T23:00:00.000Z"])
    expect(daysIn(w)).toBeCloseTo(31 + 1 / 24)
  })

  it("stops at now in the month that is not over, and rolls over the year", () => {
    expect(iso(monthWindow("2026-11", now))).toEqual(["2026-10-31T23:00:00.000Z", now.toISOString()])
    expect(iso(monthWindow("2025-12", now))).toEqual(["2025-11-30T23:00:00.000Z", "2025-12-31T23:00:00.000Z"])
  })
})

describe("dayRangeWindow", () => {
  it("counts both days", () => {
    expect(iso(dayRangeWindow("2026-11-01", "2026-11-02", now))).toEqual([
      "2026-10-31T23:00:00.000Z",
      "2026-11-02T23:00:00.000Z",
    ])
  })

  it("runs to now with no last day, or with one that is ahead", () => {
    expect(iso(dayRangeWindow("2026-11-01", null, now))).toEqual(["2026-10-31T23:00:00.000Z", now.toISOString()])
    expect(iso(dayRangeWindow("2026-11-01", "2026-12-31", now))).toEqual(["2026-10-31T23:00:00.000Z", now.toISOString()])
  })

  it("refuses what is no period", () => {
    expect(iso(dayRangeWindow("2026-02-30", null, now))).toContain("Not a date")
    expect(iso(dayRangeWindow("2026-11-01", "november", now))).toContain("Not a date")
    expect(iso(dayRangeWindow("2026-11-05", "2026-11-04", now))).toContain("before the first")
    expect(iso(dayRangeWindow("2027-01-01", null, now))).toContain("not started")
  })
})

describe("days and months", () => {
  it("reads the Norwegian day and month", () => {
    expect(osloDay(new Date("2026-10-31T23:30:00Z"))).toBe("2026-11-01")
    expect(osloMonth(new Date("2026-10-31T22:30:00Z"))).toBe("2026-10")
  })

  it("lists the months, newest first", () => {
    expect(monthsSince("2026-11", now)).toEqual(["2026-11"])
    expect(monthsSince("2026-11", new Date("2027-01-15T12:00:00Z"))).toEqual(["2027-01", "2026-12", "2026-11"])
  })

  it("takes the last days", () => {
    expect(daysIn(lastDaysWindow(7, now))).toBe(7)
  })
})
