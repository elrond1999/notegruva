/**
 * What things cost, as list prices in USD (docs/spec.md, *Cost telemetry*).
 * The only numbers of the cost report and of the *Kostnad* tab are here.
 *
 * Env: `USD_NOK` (default 9.75), `FLY_PRICE_FACTOR` (default 1; what the Fly
 * invoice says over the list price, VAT included if it is charged) and
 * `SHARED_SHARE` (default 1; Notegruva's part, 0 to 1, of the plans other
 * projects use too).
 */

/**
 * Fly Machines in Stockholm (arn), USD per 30 days, from the region table on
 * docs.fly.io/about/pricing (2026-11-23): performance-1x 2GB $34.27 and
 * performance-4x 8GB $137.08, so one performance vCPU with its 2GB is $34.27;
 * shared-cpu-1x 1GB $6.95; RAM beyond the preset's $6.24/GB. Billed per second
 * while running.
 */
const FLY_USD_PER_MONTH = {
  performanceVcpu: 34.27,
  performanceGbIncludedPerVcpu: 2,
  sharedVcpu: 6.95,
  sharedGbIncludedPerVcpu: 1,
  extraGb: 6.24,
}
/** Groups on dedicated CPUs (fly.toml `[[vm]]`); the rest are shared. `omr`
 *  is the OMR app's one machine (`apps/omr/fly.toml`, performance-2x). */
const PERFORMANCE_GROUPS = new Set(["worker", "sync", "omr"])

export interface MonthlyCost {
  /** Shown to the org's directors, so in Norwegian. */
  name: string
  usdPerMonth: number
  /** Priced by a guess, not by a price list or a measurement. */
  guess?: boolean
  /** A plan other projects use too: multiplied by SHARED_SHARE. */
  shared?: boolean
  /** On the Fly invoice: multiplied by FLY_PRICE_FACTOR. */
  fly?: boolean
}
/** What is there whether anyone scans or not, USD per 30 days (2026-11-23).
 *  The web machines are not here: their hours are measured. */
export const MONTHLY_COSTS: MonthlyCost[] = [
  { name: "SFTP-serveren for skrivere", usdPerMonth: 3.84, fly: true },
  { name: "Fast IP-adresse for SFTP", usdPerMonth: 2, fly: true },
  // $0.15 per GB for 10 machines of an image nobody has measured, about 3 GB.
  { name: "Disk for stoppede maskiner", usdPerMonth: 4.5, guess: true, fly: true },
  { name: "Database (PlanetScale)", usdPerMonth: 5, shared: true },
  { name: "E-post (Cloudflare)", usdPerMonth: 5, shared: true },
]
/** S3 Standard, eu-west-1, USD per GB for 30 days. Requests and data out are not counted. */
export const S3_USD_PER_GB_MONTH = 0.023
/** Not in any number here; printed so nobody reads the total as the whole bill. */
export const NOT_COUNTED = "VAT, S3 data out and requests, Fly data out, the domain, GitHub, development tools"

const SECONDS_PER_MONTH = 30 * 24 * 3600
export const FLY_PRICE_FACTOR = Number(process.env.FLY_PRICE_FACTOR) || 1
const sharedShareEnv = Number(process.env.SHARED_SHARE || 1)
export const SHARED_SHARE = sharedShareEnv >= 0 && sharedShareEnv <= 1 ? sharedShareEnv : 1

/** USD per million tokens: input, output, cache read, cache write. */
interface ModelPrice {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}
const LUNA_MODEL = "gpt-6-luna"
const MODEL_PRICES: Array<{ prefix: string; price: ModelPrice }> = [
  // https://developers.openai.com/api/docs/pricing (2026-12-11), short context.
  { prefix: "gpt-6.2-sol", price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 } },
  { prefix: LUNA_MODEL, price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } },
  // Anthropic list prices (claude-api skill table, 2026-10). Haiku 5.5's are
  // for prompts up to 100K tokens, which every call here is.
  { prefix: "claude-haiku-5-5", price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } },
  { prefix: "claude-haiku-4-5", price: { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 } },
  { prefix: "claude-sonnet-5-5", price: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 } },
  { prefix: "claude-opus-5-5", price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } },
]

export const USD_NOK = Number(process.env.USD_NOK) || 9.75

export interface PricedMachine {
  id?: string
  group?: string
  cpus?: number
  memoryMb?: number
}

export function flyUsdPerSecond(machine: PricedMachine): number {
  const group = machine.group ?? "local"
  if (group === "local") return 0
  const cpus = machine.cpus ?? (group === "worker" ? 4 : 1)
  const gb = (machine.memoryMb ?? (group === "worker" ? 8192 : 2048)) / 1024
  const perf = PERFORMANCE_GROUPS.has(group)
  const perVcpu = perf ? FLY_USD_PER_MONTH.performanceVcpu : FLY_USD_PER_MONTH.sharedVcpu
  const includedGb = (perf ? FLY_USD_PER_MONTH.performanceGbIncludedPerVcpu : FLY_USD_PER_MONTH.sharedGbIncludedPerVcpu) * cpus
  const monthly = cpus * perVcpu + Math.max(0, gb - includedGb) * FLY_USD_PER_MONTH.extraGb
  return (monthly / SECONDS_PER_MONTH) * FLY_PRICE_FACTOR
}

/** The worker tier's price, for rows that carry no machine (legacy, Phase 2). */
export const WORKER_USD_PER_SECOND = flyUsdPerSecond({ group: "worker", cpus: 4, memoryMb: 8192 })
/** The OMR machine's price (performance-2x, 4 GB), for rows that name no machine. */
export const OMR_USD_PER_SECOND = flyUsdPerSecond({ group: "omr", cpus: 2, memoryMb: 4096 })
/** The web tier's price (shared-cpu-1x, 2 GB), for sync rows that name no machine. */
export const WEB_USD_PER_SECOND = flyUsdPerSecond({ group: "web", cpus: 1, memoryMb: 2048 })

function modelPrice(model: string | undefined): ModelPrice | null {
  if (!model) return null
  return MODEL_PRICES.find((m) => model.startsWith(m.prefix))?.price ?? null
}

export interface Tokens {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export function tokensUsd(model: string | undefined, t: Tokens, serviceTier?: string): number | null {
  const p = modelPrice(model)
  if (!p) return null
  const standardUsd = (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + t.cacheWrite * p.cacheWrite) / 1e6
  if (!model?.startsWith(LUNA_MODEL)) return standardUsd
  if (serviceTier === "default") return standardUsd
  if (serviceTier === "flex") return standardUsd * 0.5
  return null
}
