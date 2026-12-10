// What does a note set cost to process? Prices the pipeline's own telemetry
// (`stage_timings`, docs/spec.md: *Pipeline timing & telemetry*, *Cost*):
//
//   - compute: `worker.page` rows (seconds a worker Machine spent on each page,
//     with the Machine's size) and the note-set stages that run after the
//     drain, priced with Fly's Machine prices below;
//   - model calls: `llm.call` rows (one per API call, with the tokens the
//     provider billed), priced per model below;
//   - overhead: `machine.life` rows (how long each worker boot lived) against
//     the page seconds, which is what boot and the idle tail before Fly's
//     auto-stop add on top of the work;
//   - sync: `external.sync` rows (one per upload of a set to the external
//     archive, the wall time the `sync` Machine ran Chromium for it) and
//     `external.voices` rows (the portal read before a sync, split evenly
//     over the sets it checked), priced with the Machine each row names
//     (the web Machine's price for rows with none).
//
// For a window it also prints what the service costs in all, and each org's
// part of it (docs/spec.md, *Cost telemetry* → *Cost per org*):
//
//   - fixed cost: the web machines' measured hours (`machine.life`), and the
//     list prices of what is there whether anyone scans or not;
//   - storage: the daily counts in `storage_usage`, or, before the first one,
//     what the bucket holds now (keys and sizes only, no page is downloaded;
//     `--no-storage` leaves it out);
//   - per org: the sets above added up by org, plus its share of the rest.
//
// Sets processed before these rows existed (before 2026-10-26) get a stage-sum
// ESTIMATE instead (the per-page stages' wall time, a floor on machine time),
// and their vision calls are counted from the legacy `rehearsal.vlm` /
// `ocr.vision` rows with no tokens.
//
// Run from the repo root:
//   npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.local apps/web/scripts/cost-report.mts            # last 30 days
//   npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.local apps/web/scripts/cost-report.mts --days 90
//   npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.local apps/web/scripts/cost-report.mts --from 2026-11-01 --to 2026-11-30
//   npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.local apps/web/scripts/cost-report.mts --from 2026-11-01
//   npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.local apps/web/scripts/cost-report.mts <noteSetId> [<noteSetId> ...]
//   npx tsx --tsconfig apps/web/tsconfig.json --env-file=apps/web/.env.local apps/web/scripts/cost-report.mts --json
//
// --from and --to are Norwegian dates, both counted. Without --to the period
// runs to now.
//
// The calculation is in src/lib/metrics/ (the *Kostnad* tab shows the same
// numbers); prices and their env variables are in cost-prices.ts there.

import { dayRangeWindow, daysIn, lastDaysWindow, osloDay, type CostWindow } from "../src/lib/metrics/cost-window.js"
import {
  FLY_PRICE_FACTOR,
  NOT_COUNTED,
  SHARED_SHARE,
  USD_NOK,
  WEB_USD_PER_SECOND,
  WORKER_USD_PER_SECOND,
} from "../src/lib/metrics/cost-prices.js"

const args = process.argv.slice(2)
const json = args.includes("--json")
const noStorage = args.includes("--no-storage")
const VALUE_FLAGS = ["--days", "--from", "--to"]

function fail(message: string): never {
  console.error(message)
  process.exit(2)
}

function flagValue(flag: string): string | null {
  const i = args.indexOf(flag)
  if (i < 0) return null
  const value = args[i + 1]
  return value && !value.startsWith("--") ? value : fail(`${flag} needs a value`)
}

function readWindow(now: Date): CostWindow {
  const [days, from, to] = VALUE_FLAGS.map(flagValue)
  if (from === null || from === undefined) {
    if (to) fail("--to needs --from")
    const n = days ? Number(days) : 30
    return n > 0 ? lastDaysWindow(n, now) : fail(`--days needs a number above zero: ${days}`)
  }
  if (days) fail("Use either --days or --from/--to")
  const window = dayRangeWindow(from, to ?? null, now)
  return "error" in window ? fail(window.error) : window
}

const setIds = args.filter((a, i) => !a.startsWith("--") && !VALUE_FLAGS.includes(args[i - 1] ?? ""))
const window = readWindow(new Date())
if (setIds.length > 0 && VALUE_FLAGS.some((f) => args.includes(f))) fail("Give either note set ids or a period")
const since = window.from
const lastDay = osloDay(new Date(window.to.getTime() - 1))
const days = Math.round(daysIn(window) * 10) / 10

// Loaded after the arguments are checked: this opens the database.
const { readNoteSetCosts } = await import("../src/lib/metrics/note-set-cost.js")
const { readServiceCost } = await import("../src/lib/metrics/service-cost.js")
const { measureStorage, readStorageUse } = await import("../src/lib/metrics/storage-usage.js")
const { getStorage } = await import("../src/lib/storage/index.js")

/** The stored counts, or the bucket as it is now when there are none. */
async function readStorage() {
  if (noStorage) return null
  try {
    const stored = await readStorageUse(window)
    if (stored) return stored
  } catch {
    // The table is made when the app boots; before that deploy it is not there.
  }
  try {
    return process.env.S3_BUCKET && process.env.AWS_ACCESS_KEY_ID ? await measureStorage(getStorage("remote")) : null
  } catch (err) {
    console.error(`Storage not read, left out: ${err instanceof Error ? err.message : "Unknown error"}`)
    return null
  }
}

/** An org's name and whether it is a demo, from WorkOS; the id when that fails. */
const orgNames = new Map<string, string>()
async function readOrgIsDemo(orgId: string): Promise<boolean> {
  try {
    const resp = await fetch(`https://api.workos.com/organizations/${encodeURIComponent(orgId)}`, {
      headers: { Authorization: `Bearer ${process.env.WORKOS_API_KEY}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!resp.ok) throw new Error(`WorkOS answered ${resp.status}`)
    const org = (await resp.json()) as { name?: string; metadata?: Record<string, string> | null }
    if (org.name) orgNames.set(orgId, org.name)
    return org.metadata?.plan === "demo"
  } catch (err) {
    console.error(`No name or plan for ${orgId}, counted as a full org: ${err instanceof Error ? err.message : "Unknown error"}`)
    return false
  }
}

const service =
  setIds.length > 0 ? null : await readServiceCost(window, { isDemo: readOrgIsDemo, storage: await readStorage() })
const work = service?.work ?? (await readNoteSetCosts(window, setIds))
const { sets, deletedSets: orphans, llmByTask: byTask } = work
const orphansUsd = orphans.totalUsd
const { workerBoots, workerLifeSec, workerBusySec, overheadFactor, omrBoots, omrLifeSec, omrBusySec, omrOverheadFactor } =
  work.fleet

const report = {
  window:
    setIds.length > 0
      ? { noteSetIds: setIds }
      : { since: window.from.toISOString(), until: window.to.toISOString(), days },
  prices: {
    usdNok: USD_NOK,
    flyPriceFactor: FLY_PRICE_FACTOR,
    sharedShare: SHARED_SHARE,
    workerUsdPerHour: WORKER_USD_PER_SECOND * 3600,
    webUsdPerHour: WEB_USD_PER_SECOND * 3600,
  },
  fleet: work.fleet,
  sets,
  deletedSets: orphans,
  totals: {
    pages: sets.reduce((a, s) => a + s.pages, 0),
    computeUsd: sets.reduce((a, s) => a + s.computeUsd, 0) + orphans.computeUsd,
    llmUsd: sets.reduce((a, s) => a + s.llmUsd, 0) + orphans.llmUsd,
    syncSec: sets.reduce((a, s) => a + s.syncSec, 0) + orphans.syncSec,
    syncUsd: sets.reduce((a, s) => a + s.syncUsd, 0) + orphans.syncUsd,
    omrPages: sets.reduce((a, s) => a + s.omrPages, 0),
    omrSec: sets.reduce((a, s) => a + s.omrSec, 0) + orphans.omrSec,
    omrUsd: sets.reduce((a, s) => a + s.omrUsd, 0) + orphans.omrUsd,
    totalUsd: sets.reduce((a, s) => a + s.totalUsd, 0) + orphansUsd,
  },
  llmByTask: Object.fromEntries(byTask),
  legacyVlmCalls: work.legacyVlmCalls,
  service: service && {
    fixed: service.fixed,
    fixedUsd: service.fixedUsd,
    storage: service.storage,
    orgs: service.orgs.map((o) => ({ ...o, name: orgNames.get(o.orgId) ?? o.orgId })),
    payingOrgs: service.payingOrgs,
    totalUsd: service.totalUsd,
    notCounted: NOT_COUNTED,
  },
}

if (json) {
  // Exit once the write is done: into a pipe, stdout is async and an exit
  // right after console.log cut the JSON at 64 KB.
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`, () => process.exit(0))
  await new Promise(() => {})
}

const usd = (v: number) => `$${v.toFixed(3)}`
const pad = (s: string, n: number) => s.padEnd(n)
const rpad = (s: string, n: number) => s.padStart(n)

console.log(
  setIds.length > 0
    ? `Cost of ${setIds.length} note set(s)`
    : `Cost of note sets processed ${osloDay(since)} to ${lastDay} (${days} days)`,
)
console.log(
  `Prices: worker Machine ${usd(WORKER_USD_PER_SECOND * 3600)}/h, web Machine ${usd(WEB_USD_PER_SECOND * 3600)}/h (×${FLY_PRICE_FACTOR}), 1 USD = ${USD_NOK} NOK`,
)
if (overheadFactor === null) {
  console.log(
    "Fleet overhead: no machine.life rows in the window yet, compute below is BUSY time only (no boot / idle tail).",
  )
} else {
  console.log(
    `Fleet overhead: ${workerBoots} worker boots lived ${workerLifeSec.toFixed(0)} s for ${workerBusySec.toFixed(0)} s of page work, factor ${overheadFactor.toFixed(2)} (applied to compute below).`,
  )
}
// Reading music: the OMR machine's own line, with its own overhead.
if (omrBusySec > 0 || omrBoots > 0) {
  console.log(
    omrOverheadFactor === null
      ? `Reading music: ${omrBusySec.toFixed(0)} s of reading, no machine.life row of the OMR machine in the window yet, so the cost below is reading time only.`
      : `Reading music: ${omrBoots} OMR machine boots lived ${omrLifeSec.toFixed(0)} s for ${omrBusySec.toFixed(0)} s of reading, factor ${omrOverheadFactor.toFixed(2)} (applied to music $ below).`,
  )
}
console.log("")
console.log(
  `${pad("note set", 23)} ${pad("title", 24)} ${rpad("pages", 5)} ${rpad("cpu s", 7)} ${rpad("cpu $", 7)} ${rpad("calls", 5)} ${rpad("tok in", 8)} ${rpad("tok out", 7)} ${rpad("llm $", 7)} ${rpad("sync s", 6)} ${rpad("sync $", 7)} ${rpad("music s", 7)} ${rpad("music $", 7)} ${rpad("total $", 8)} ${rpad("NOK/pg", 6)}  flags`,
)
for (const s of sets) {
  const flags = [
    s.computeEstimated ? "cpu-estimated" : "",
    s.legacyVlmCalls > 0 ? `${s.legacyVlmCalls} legacy vlm calls (no tokens)` : "",
    s.llmUnpriced > 0 ? `${s.llmUnpriced} unpriced calls` : "",
    s.llmFailed > 0 ? `${s.llmFailed} failed calls` : "",
    s.syncRuns > 1 ? `${s.syncRuns} syncs` : "",
    s.syncFailed > 0 ? `${s.syncFailed} failed syncs` : "",
  ]
    .filter(Boolean)
    .join(", ")
  console.log(
    `${pad(s.id, 23)} ${pad(s.title.slice(0, 24), 24)} ${rpad(String(s.pages), 5)} ${rpad(s.computeSec.toFixed(0), 7)} ${rpad(usd(s.computeUsd), 7)} ${rpad(String(s.llmCalls), 5)} ${rpad(String(s.llmTokensIn), 8)} ${rpad(String(s.llmTokensOut), 7)} ${rpad(usd(s.llmUsd), 7)} ${rpad(s.syncSec.toFixed(0), 6)} ${rpad(usd(s.syncUsd), 7)} ${rpad(s.omrSec.toFixed(0), 7)} ${rpad(usd(s.omrUsd), 7)} ${rpad(usd(s.totalUsd), 8)} ${rpad(s.nokPerPage === null ? "-" : s.nokPerPage.toFixed(3), 6)}  ${flags}`,
  )
}
if (orphans.computeSec > 0 || orphans.llmCalls > 0 || orphans.syncSec > 0 || orphans.omrSec > 0) {
  console.log(
    `${pad("(deleted sets)", 23)} ${pad("rows of sets that no longer exist", 24)} ${rpad("-", 5)} ${rpad(orphans.computeSec.toFixed(0), 7)} ${rpad(usd(orphans.computeUsd), 7)} ${rpad(String(orphans.llmCalls), 5)} ${rpad("", 8)} ${rpad("", 7)} ${rpad(usd(orphans.llmUsd), 7)} ${rpad(orphans.syncSec.toFixed(0), 6)} ${rpad(usd(orphans.syncUsd), 7)} ${rpad(orphans.omrSec.toFixed(0), 7)} ${rpad(usd(orphans.omrUsd), 7)} ${rpad(usd(orphansUsd), 8)}`,
  )
}
console.log("")
console.log(
  `Totals: ${report.totals.pages} pages, compute ${usd(report.totals.computeUsd)}, model calls ${usd(report.totals.llmUsd)}, sync ${usd(report.totals.syncUsd)} (${(report.totals.syncSec / 60).toFixed(1)} min), reading music ${usd(report.totals.omrUsd)} (${report.totals.omrPages} pages, ${(report.totals.omrSec / 60).toFixed(1)} min), total ${usd(report.totals.totalUsd)} (${(report.totals.totalUsd * USD_NOK).toFixed(2)} NOK)` +
    (report.totals.pages > 0
      ? `, ${((report.totals.totalUsd * USD_NOK) / report.totals.pages).toFixed(3)} NOK/page`
      : ""),
)
if (report.legacyVlmCalls > 0) {
  console.log(
    `Legacy vision calls (before llm.call rows, no tokens recorded): ${report.legacyVlmCalls} rehearsal.vlm/ocr.vision rows; a rehearsal.vlm row is two banded Haiku calls.`,
  )
}
if (byTask.size > 0) {
  console.log("")
  console.log("Model calls by task:")
  for (const [key, v] of byTask) {
    console.log(
      `  ${pad(key, 56)} ${rpad(String(v.calls), 5)} calls ${rpad(String(v.failed), 3)} failed  in ${rpad(String(v.tokens.input + v.tokens.cacheRead + v.tokens.cacheWrite), 8)}  out ${rpad(String(v.tokens.output), 7)}  ${v.usd === null ? "unpriced" : usd(v.usd)}`,
    )
  }
}
if (service) {
  const nok = (v: number) => `${(v * USD_NOK).toFixed(0)} kr`
  console.log("")
  console.log(`Fixed cost, ${osloDay(since)} to ${lastDay} (${days} days):`)
  for (const c of service.fixed) {
    const note = c.guess
      ? "a guess"
      : c.shared
        ? `used by other projects too, ${Math.round(SHARED_SHARE * 100)}% counted`
        : ""
    console.log(`  ${pad(c.name, 44)} ${rpad(usd(c.usd), 8)} ${rpad(nok(c.usd), 8)}  ${note}`)
  }
  console.log(`  ${pad("Sum", 44)} ${rpad(usd(service.fixedUsd), 8)} ${rpad(nok(service.fixedUsd), 8)}`)
  console.log("")
  console.log(
    service.storage
      ? `Storage: ${(service.storage.totalBytes / 1e9).toFixed(1)} GB, ${usd(service.storage.usd)} (${(service.storage.unknownBytes / 1e9).toFixed(1)} GB belongs to no page, split by the orgs' bytes)`
      : "Storage: not read, left out of the totals below",
  )
  console.log(
    `Worker machines by their measured life: ${usd(workerLifeSec * WORKER_USD_PER_SECOND)} (a floor: a killed machine writes no row); the report counts ${usd(report.totals.computeUsd)}`,
  )
  console.log("")
  console.log(
    `${pad("org", 34)} ${rpad("pages", 6)} ${rpad("use", 8)} ${rpad("deleted", 8)} ${rpad("storage", 8)} ${rpad("fixed", 8)} ${rpad("total", 8)}`,
  )
  for (const o of service.orgs) {
    const name = `${orgNames.get(o.orgId) ?? o.orgId}${o.demo ? " (demo)" : ""}`
    console.log(
      `${pad(name.slice(0, 34), 34)} ${rpad(String(o.pages), 6)} ${rpad(nok(o.usageUsd), 8)} ${rpad(nok(o.deletedSetsUsd), 8)} ${rpad(nok(o.storageUsd), 8)} ${rpad(nok(o.fixedUsd), 8)} ${rpad(nok(o.totalUsd), 8)}`,
    )
  }
  console.log(`${pad("All", 34)} ${rpad("", 42)} ${rpad(nok(service.totalUsd), 8)}`)
  console.log(
    "pages: all the org has now. use: compute, model calls, sync and reading music of its sets above. deleted: its share of work for sets that are gone.",
  )
  console.log(`Not counted: ${NOT_COUNTED}.`)
}
process.exit(0)
