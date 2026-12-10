/**
 * What the whole service cost in a period and each org's part of it, in USD
 * (docs/spec.md, *Cost telemetry* → *Cost per org*). It reads every org's
 * numbers, so a page that shows one org goes through `readOrgCost`, which
 * hands out that org's own rows only.
 */
import { sql } from "drizzle-orm"
import { db, rowsOf } from "@/db/index"
import { FLY_PRICE_FACTOR, flyUsdPerSecond, MONTHLY_COSTS, S3_USD_PER_GB_MONTH, SHARED_SHARE } from "./cost-prices"
import { daysIn, type CostWindow } from "./cost-window"
import { readNoteSetCosts, type NoteSetCosts, type SetCost } from "./note-set-cost"
import { splitOrgCosts, type OrgCost } from "./org-cost"
import { readStorageUse, UNKNOWN_ORG, type StorageUse } from "./storage-usage"

export interface FixedCost {
  name: string
  usd: number
  guess: boolean
  shared: boolean
}

export interface ServiceOrg extends OrgCost {
  computeUsd: number
  llmUsd: number
  syncUsd: number
  /** Reading music (the OMR machine). */
  omrUsd: number
  /** All pages the org has now. */
  pages: number
  storageBytes: number
}

export interface ServiceCost {
  window: CostWindow
  work: NoteSetCosts
  fixed: FixedCost[]
  fixedUsd: number
  storage: { totalBytes: number; unknownBytes: number; usd: number } | null
  orgs: ServiceOrg[]
  /** Orgs the fixed cost is split over. */
  payingOrgs: number
  totalUsd: number
}

export interface ServiceCostOptions {
  /** Whether an org is a demo. From WorkOS, so the caller brings it. */
  isDemo: (orgId: string) => Promise<boolean>
  /** A storage count to use instead of the stored ones. */
  storage?: StorageUse | null
}

const sum = (values: number[]): number => values.reduce((a, v) => a + v, 0)
const num = (v: unknown): number => Number(v) || 0

export async function readServiceCost(window: CostWindow, options: ServiceCostOptions): Promise<ServiceCost> {
  const months = daysIn(window) / 30
  const work = await readNoteSetCosts(window)

  const web = work.life.filter((r) => r.machine?.group === "web")
  const webHours = sum(web.map((r) => num(r.life_ms))) / 3_600_000
  const fixed: FixedCost[] = [
    {
      name: `Nettstedet (${webHours.toFixed(0)} timer oppe)`,
      usd: sum(web.map((r) => (num(r.life_ms) / 1000) * flyUsdPerSecond(r.machine ?? {}))),
      guess: false,
      shared: false,
    },
    ...MONTHLY_COSTS.map((c) => ({
      name: c.name,
      usd: c.usdPerMonth * months * (c.fly ? FLY_PRICE_FACTOR : 1) * (c.shared ? SHARED_SHARE : 1),
      guess: c.guess ?? false,
      shared: c.shared ?? false,
    })),
  ]
  const fixedUsd = sum(fixed.map((c) => c.usd))

  const use = options.storage !== undefined ? options.storage : await readStorageUse(window)
  const totalBytes = use ? sum([...use.values()]) : 0
  const storageUsd = (totalBytes / 1e9) * S3_USD_PER_GB_MONTH * months

  // Every org that had a note set by the end of the window, also one that did
  // nothing in it: it has storage and its share of the fixed cost. An org that
  // came later must not make a past month cheaper for the others.
  const orgRows = rowsOf<{ org_id: string; pages: number }>(
    await db.execute(sql`
      select ns.org_id, count(f.id) as pages
      from note_sets ns left join files f on f.note_set_id = ns.id
      group by 1 having min(ns.created_at) < ${window.to.toISOString()}::timestamptz
      order by 1
    `),
  )
  const usage = await Promise.all(
    orgRows.map(async (o) => {
      const own = work.sets.filter((s) => s.orgId === o.org_id)
      return {
        orgId: o.org_id,
        demo: await options.isDemo(o.org_id),
        usageUsd: sum(own.map((s) => s.totalUsd)),
        storageBytes: use?.get(o.org_id) ?? 0,
        computeUsd: sum(own.map((s) => s.computeUsd)),
        llmUsd: sum(own.map((s) => s.llmUsd)),
        syncUsd: sum(own.map((s) => s.syncUsd)),
        omrUsd: sum(own.map((s) => s.omrUsd)),
        pages: num(o.pages),
      }
    }),
  )
  const split = splitOrgCosts(usage, { fixedUsd, deletedSetsUsd: work.deletedSets.totalUsd, storageUsd })
  const orgs = usage.flatMap((u) => {
    const cost = split.find((c) => c.orgId === u.orgId)
    return cost ? [{ ...u, ...cost }] : []
  })
  return {
    window,
    work,
    fixed,
    fixedUsd,
    storage: use && { totalBytes, unknownBytes: use.get(UNKNOWN_ORG) ?? 0, usd: storageUsd },
    orgs,
    payingOrgs: orgs.filter((o) => o.fixedUsd > 0).length,
    totalUsd: sum(orgs.map((o) => o.totalUsd)),
  }
}

/** One org's part of a period: its own row, its share of each fixed cost, its own sets. */
export interface OrgCostReport {
  cost: ServiceOrg
  /** Whether the storage has been counted yet. */
  storageKnown: boolean
  fixed: FixedCost[]
  payingOrgs: number
  sets: SetCost[]
}

/** What `orgId` may see. Null when the org had no note set in the period. */
export function orgCostReport(service: ServiceCost, orgId: string): OrgCostReport | null {
  const cost = service.orgs.find((o) => o.orgId === orgId)
  if (!cost) return null
  const share = service.fixedUsd > 0 ? cost.fixedUsd / service.fixedUsd : 0
  return {
    cost,
    storageKnown: service.storage !== null,
    fixed: service.fixed.map((c) => ({ ...c, usd: c.usd * share })),
    payingOrgs: service.payingOrgs,
    sets: service.work.sets.filter((s) => s.orgId === orgId),
  }
}

export async function readOrgCost(
  orgId: string,
  window: CostWindow,
  options: ServiceCostOptions,
): Promise<OrgCostReport | null> {
  return orgCostReport(await readServiceCost(window, options), orgId)
}
