/**
 * Splits what the service cost in a window over the orgs that use it
 * (docs/spec.md, *Cost telemetry* → *Cost per org*). Pure, all amounts in USD:
 * `scripts/cost-report.mts` reads the numbers and prints the result.
 */

export interface OrgUsageCost {
  orgId: string
  /** A demo org's use is shown, but it carries no share of the fixed cost. */
  demo: boolean
  /** Worker time, model calls and sync of the org's note sets. */
  usageUsd: number
  /** Bytes in storage whose page belongs to the org. */
  storageBytes: number
}

export interface SharedCosts {
  /** Costs that are there whether anyone scans or not (machines, database, ...). */
  fixedUsd: number
  /** Work for note sets that no longer exist, so no org can be read from them. */
  deletedSetsUsd: number
  /** The whole storage bill, blobs of unknown pages included. */
  storageUsd: number
}

export interface OrgCost {
  orgId: string
  demo: boolean
  usageUsd: number
  deletedSetsUsd: number
  storageUsd: number
  fixedUsd: number
  totalUsd: number
}

/**
 * Each weight's part of the whole; an equal part each when no weight is above
 * zero (nothing to go by), so a cost is never dropped.
 */
function shares(weights: number[]): number[] {
  const sum = weights.reduce((a, w) => a + w, 0)
  return weights.map((w) => (sum > 0 ? w / sum : 1 / weights.length))
}

/**
 * Own use stays with the org. Work for deleted sets follows use, storage
 * follows bytes, and the fixed cost is split evenly over the orgs that are not
 * demos (over all of them when every org is a demo). The rows add up to
 * everything that went in, as long as there is at least one org.
 */
export function splitOrgCosts(orgs: OrgUsageCost[], shared: SharedCosts): OrgCost[] {
  const useShares = shares(orgs.map((o) => o.usageUsd))
  const storageShares = shares(orgs.map((o) => o.storageBytes))
  const fixedShares = shares(orgs.map((o) => (o.demo ? 0 : 1)))
  return orgs.map((o, i) => {
    const deletedSetsUsd = shared.deletedSetsUsd * (useShares[i] ?? 0)
    const storageUsd = shared.storageUsd * (storageShares[i] ?? 0)
    const fixedUsd = shared.fixedUsd * (fixedShares[i] ?? 0)
    return {
      orgId: o.orgId,
      demo: o.demo,
      usageUsd: o.usageUsd,
      deletedSetsUsd,
      storageUsd,
      fixedUsd,
      totalUsd: o.usageUsd + deletedSetsUsd + storageUsd + fixedUsd,
    }
  })
}
