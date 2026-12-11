import { describe, expect, it } from "vitest"
import { costViewModel, formatKr, formatMonth, pickMonth } from "@/lib/cost-view-model"
import type { OrgCostReport } from "@/lib/metrics/service-cost"
import type { SetCost } from "@/lib/metrics/note-set-cost"

const set = (id: string, totalUsd: number, title = id): SetCost => ({
  id,
  orgId: "a",
  title,
  createdAt: "2026-11-01",
  pages: 10,
  computeSec: 0,
  computeUsd: totalUsd,
  computeEstimated: false,
  llmCalls: 0,
  llmFailed: 0,
  llmTokensIn: 0,
  llmTokensOut: 0,
  llmUsd: 0,
  llmUnpriced: 0,
  legacyVlmCalls: 0,
  syncRuns: 0,
  syncFailed: 0,
  syncSec: 0,
  syncUsd: 0,
  omrPages: 0,
  omrSec: 0,
  omrUsd: 0,
  totalUsd,
  nokPerPage: null,
})

const report: OrgCostReport = {
  cost: {
    orgId: "a",
    demo: false,
    usageUsd: 6,
    computeUsd: 5,
    llmUsd: 0,
    syncUsd: 1,
    omrUsd: 0,
    deletedSetsUsd: 0,
    storageUsd: 2,
    fixedUsd: 10,
    totalUsd: 18,
    pages: 20,
    storageBytes: 54_570_000_000,
  },
  storageKnown: true,
  fixed: [{ name: "Disk", usd: 10, guess: true, shared: false }],
  payingOrgs: 1,
  sets: [set("small", 1), set("big", 4, "")],
}

describe("costViewModel", () => {
  it("shows kroner, leaves out what cost nothing, and adds up", () => {
    const m = costViewModel(report, 10)
    expect(m.totalKr).toBe(180)
    expect(m.lines.map((l) => [l.label, l.kr])).toEqual([
      ["Faste kostnader", 100],
      ["Lesing av sider", 50],
      ["Publisering til Styreportalen", 10],
      ["Lagring", 20],
    ])
    expect(m.lines.reduce((a, l) => a + l.kr, 0)).toBe(m.totalKr)
    expect(m.lines.at(-1)?.note).toBe("54,6 GB")
  })

  it("shows reading music as a line of its own, only when it cost something", () => {
    const m = costViewModel({ ...report, cost: { ...report.cost, omrUsd: 0.5, usageUsd: 6.5, totalUsd: 18.5 } }, 10)
    expect(m.lines.map((l) => l.label)).toEqual([
      "Faste kostnader",
      "Lesing av sider",
      "Notelesing",
      "Publisering til Styreportalen",
      "Lagring",
    ])
    expect(m.lines.find((l) => l.label === "Notelesing")?.kr).toBe(5)
    expect(m.lines.reduce((a, l) => a + l.kr, 0)).toBe(m.totalKr)
  })

  it("lists the dearest set first and names guesses", () => {
    const m = costViewModel(report, 10)
    expect(m.sets.map((s) => s.title)).toEqual(["Uten tittel", "small"])
    expect(m.fixed).toEqual([{ label: "Disk", kr: 100, note: "Anslag" }])
  })

  it("says how many share the fixed cost, and that storage is not counted yet", () => {
    const m = costViewModel({ ...report, payingOrgs: 3, storageKnown: false }, 10)
    expect(m.lines[0]?.note).toContain("3 organisasjoner")
    expect(m.lines.at(-1)).toEqual({ label: "Lagring", kr: 0, note: "Ikke målt ennå" })
  })
})

describe("formatting", () => {
  it("keeps the øre of small amounts", () => {
    expect([formatKr(0), formatKr(0.14), formatKr(112.4)]).toEqual(["0 kr", "0,14 kr", "112 kr"])
  })

  it("names the month and falls back to the newest", () => {
    expect(formatMonth("2026-11")).toBe("november 2026")
    expect(pickMonth("2026-11", ["2026-12", "2026-11"])).toBe("2026-11")
    expect(pickMonth("1999-01", ["2026-12", "2026-11"])).toBe("2026-12")
    expect(pickMonth(undefined, ["2026-12"])).toBe("2026-12")
  })
})
