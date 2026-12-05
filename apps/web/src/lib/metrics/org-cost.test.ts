import { describe, expect, it } from "vitest"
import { splitOrgCosts, type OrgUsageCost } from "@/lib/metrics/org-cost"

const org = (orgId: string, over: Partial<OrgUsageCost> = {}): OrgUsageCost => ({
  orgId,
  demo: false,
  usageUsd: 0,
  storageBytes: 0,
  ...over,
})
const shared = { fixedUsd: 30, deletedSetsUsd: 4, storageUsd: 2 }
const sum = (values: number[]) => values.reduce((a, v) => a + v, 0)

describe("splitOrgCosts", () => {
  it("gives a lone org everything", () => {
    const [row] = splitOrgCosts([org("a", { usageUsd: 10, storageBytes: 5 })], shared)
    expect(row).toMatchObject({ usageUsd: 10, deletedSetsUsd: 4, storageUsd: 2, fixedUsd: 30, totalUsd: 46 })
  })

  it("splits fixed evenly, deleted sets by use and storage by bytes", () => {
    const [a, b] = splitOrgCosts(
      [org("a", { usageUsd: 9, storageBytes: 1 }), org("b", { usageUsd: 3, storageBytes: 3 })],
      shared,
    )
    expect(a).toMatchObject({ fixedUsd: 15, deletedSetsUsd: 3, storageUsd: 0.5, totalUsd: 27.5 })
    expect(b).toMatchObject({ fixedUsd: 15, deletedSetsUsd: 1, storageUsd: 1.5, totalUsd: 20.5 })
  })

  it("gives a demo org no fixed cost, but shows its use", () => {
    const [full, demo] = splitOrgCosts([org("full", { usageUsd: 3 }), org("demo", { demo: true, usageUsd: 1 })], shared)
    expect(full?.fixedUsd).toBe(30)
    expect(demo).toMatchObject({ fixedUsd: 0, usageUsd: 1, deletedSetsUsd: 1 })
  })

  it("drops nothing when no org has use or storage, or all are demos", () => {
    const rows = splitOrgCosts([org("a", { demo: true }), org("b", { demo: true })], shared)
    expect(sum(rows.map((r) => r.totalUsd))).toBeCloseTo(36)
  })

  it("returns nothing without orgs", () => {
    expect(splitOrgCosts([], shared)).toEqual([])
  })
})
