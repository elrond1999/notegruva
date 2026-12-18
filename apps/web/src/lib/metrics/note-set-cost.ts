/**
 * What the work on each note set cost in a period, from the pipeline's own
 * telemetry (`stage_timings`; docs/spec.md, *Cost telemetry*). All amounts in
 * USD. Read by `scripts/cost-report.mts` and, through `service-cost.ts`, the
 * *Kostnad* tab.
 */
import { sql, type SQL } from "drizzle-orm"
import { db, rowsOf } from "@/db/index"
import {
  flyUsdPerSecond,
  OMR_USD_PER_SECOND,
  tokensUsd,
  USD_NOK,
  WEB_USD_PER_SECOND,
  WORKER_USD_PER_SECOND,
  type PricedMachine,
  type Tokens,
} from "./cost-prices"
import type { CostWindow } from "./cost-window"

/** Per-page stages whose wall time approximates a worker's busy time on a
 *  page, for sets that predate `worker.page` rows. Sub-stages (ocr.*, orient.*,
 *  rehearsal.*) nest inside these or run concurrently with them. */
const LEGACY_PAGE_STAGES = [
  "pdf-render",
  "pdf-split",
  "orient",
  "clean",
  "split-detect",
  "extract",
  "preview",
  "upload.cleaned",
  "upload.preview",
  "display",
  "upload.display",
]

/** Note-set stages (Phase 2) that run on the worker after the drain. */
const NOTE_SET_STAGES = ["analyze", "dedupe", "voice-dedupe", "key-consensus", "store", "piece-cluster"]

interface SetRow {
  id: string
  org_id: string
  title: string | null
  created_at: string
  pages: number
}

interface PageComputeRow {
  set_id: string
  machine: PricedMachine | null
  concurrency: number
  pages: number
  busy_ms: number
}

interface LegacyComputeRow {
  set_id: string
  files: number
  busy_ms: number
}

interface NoteSetStageRow {
  set_id: string
  busy_ms: number
}

interface LlmRow {
  set_id: string | null
  task: string
  provider: string
  model: string | null
  service_tier: string | null
  calls: number
  failed: number
  input: number
  output: number
  cache_read: number
  cache_write: number
}

interface LegacyLlmRow {
  set_id: string | null
  stage: string
  calls: number
}

interface SyncRow {
  set_id: string
  machine: PricedMachine | null
  runs: number
  failed: number
  busy_ms: number
}

interface OmrRow {
  set_id: string
  machine: PricedMachine | null
  pages: number
  busy_ms: number
}

export interface LifeRow {
  machine: PricedMachine | null
  boots: number
  life_ms: number
  pages: number
}

export interface SetCost {
  id: string
  orgId: string
  title: string
  createdAt: string
  pages: number
  computeSec: number
  computeUsd: number
  computeEstimated: boolean
  llmCalls: number
  llmFailed: number
  llmTokensIn: number
  llmTokensOut: number
  llmUsd: number
  llmUnpriced: number
  legacyVlmCalls: number
  syncRuns: number
  syncFailed: number
  syncSec: number
  syncUsd: number
  /** Pages of the set whose music the OMR service read, its time, and what
   *  that cost with the OMR machine's own overhead. */
  omrPages: number
  omrSec: number
  omrUsd: number
  totalUsd: number
  nokPerPage: number | null
}

const num = (v: unknown): number => (typeof v === "number" ? v : Number(v) || 0)

/** `in (...)` list for a string array (drizzle expands an array param to a tuple). */
const inList = (values: string[]) => sql.join(values.map((v) => sql`${v}`), sql`, `)

/** Seconds and USD of sync rows, priced by the machine each row names. */
function syncCost(list: SyncRow[]): { sec: number; usd: number } {
  return list.reduce(
    (a, r) => {
      const sec = num(r.busy_ms) / 1000
      const perSec = r.machine?.group ? flyUsdPerSecond(r.machine) : WEB_USD_PER_SECOND
      return { sec: a.sec + sec, usd: a.usd + sec * perSec }
    },
    { sec: 0, usd: 0 },
  )
}

/** Seconds and USD of `omr.page` rows, before the OMR machine's overhead. */
function omrCost(list: OmrRow[]): { pages: number; sec: number; usd: number } {
  return list.reduce(
    (a, r) => {
      const sec = num(r.busy_ms) / 1000
      const perSec = r.machine?.group ? flyUsdPerSecond(r.machine) : OMR_USD_PER_SECOND
      return { pages: a.pages + num(r.pages), sec: a.sec + sec, usd: a.usd + sec * perSec }
    },
    { pages: 0, sec: 0, usd: 0 },
  )
}

export interface NoteSetCosts {
  sets: SetCost[]
  /** Work for sets that no longer exist (deleted, or merged away with their pages moved). */
  deletedSets: {
    computeSec: number
    computeUsd: number
    llmCalls: number
    llmUsd: number
    syncSec: number
    syncUsd: number
    omrSec: number
    omrUsd: number
    totalUsd: number
  }
  fleet: {
    workerBoots: number
    workerLifeSec: number
    workerBusySec: number
    overheadFactor: number | null
    /** The OMR machine: its boots, its life against the pages it read, and
     *  the factor between the two (null until both are measured). */
    omrBoots: number
    omrLifeSec: number
    omrBusySec: number
    omrOverheadFactor: number | null
  }
  /** Machine lifetimes that ended in the window, by machine. */
  life: LifeRow[]
  llmByTask: Map<string, { calls: number; failed: number; tokens: Tokens; usd: number | null }>
  legacyVlmCalls: number
}

/**
 * The cost of every set worked on in the window, or of the given sets whenever
 * they were worked on. The fleet overhead is the window's either way.
 */
export async function readNoteSetCosts(window: CostWindow, setIds: string[] | null = null): Promise<NoteSetCosts> {
  const inWindow = (table: "st" | "stage_timings"): SQL =>
    sql`${sql.raw(table)}.recorded_at >= ${window.from.toISOString()}::timestamptz and ${sql.raw(table)}.recorded_at < ${window.to.toISOString()}::timestamptz`

  // Attribution: a page's rows follow the file to the set it is in NOW (batch
  // grouping and "Flytt til…" move pages between sets after processing); rows
  // with no file fall back to the set they were recorded under.
  const setExpr = sql`coalesce(f.note_set_id, st.note_set_id)`
  const scope = setIds
    ? sql`${setExpr} in (${inList(setIds)})`
    : sql`${inWindow("st")}`

  // A voices check names its sets in `detail.noteSetIds`, not in `note_set_id`.
  const voicesScope = setIds
    ? sql`ids.set_id in (${inList(setIds)})`
    : sql`${inWindow("st")}`

  const setRows = rowsOf<SetRow>(
    await db.execute(sql`
      select ns.id, ns.org_id, ns.title, ns.created_at,
             (select count(*) from files f where f.note_set_id = ns.id) as pages
      from note_sets ns
      where ns.id in (
        select distinct ${setExpr} from stage_timings st left join files f on f.id = st.file_id
        where ${scope} and ${setExpr} is not null
        union
        select ids.set_id from stage_timings st
        cross join lateral jsonb_array_elements_text(st.detail->'noteSetIds') as ids(set_id)
        where st.stage = 'external.voices' and ${voicesScope})
      order by ns.created_at
    `),
  )

  const pageCompute = rowsOf<PageComputeRow>(
    await db.execute(sql`
      select ${setExpr} as set_id, st.detail->'machine' as machine,
             coalesce((st.detail->>'concurrency')::int, 1) as concurrency,
             count(*) as pages, sum(st.duration_ms) as busy_ms
      from stage_timings st left join files f on f.id = st.file_id
      where st.stage = 'worker.page' and ${scope}
      group by 1, 2, 3
    `),
  )

  const legacyCompute = rowsOf<LegacyComputeRow>(
    await db.execute(sql`
      select ${setExpr} as set_id, count(distinct st.file_id) as files, sum(st.duration_ms) as busy_ms
      from stage_timings st left join files f on f.id = st.file_id
      where st.stage in (${inList(LEGACY_PAGE_STAGES)}) and ${scope}
        and not exists (select 1 from stage_timings w where w.stage = 'worker.page' and w.file_id = st.file_id)
      group by 1
    `),
  )

  const noteSetCompute = rowsOf<NoteSetStageRow>(
    await db.execute(sql`
      select ${setExpr} as set_id, sum(st.duration_ms) as busy_ms
      from stage_timings st left join files f on f.id = st.file_id
      where st.stage in (${inList(NOTE_SET_STAGES)}) and st.file_id is null and ${scope}
      group by 1
    `),
  )

  const llmRows = rowsOf<LlmRow>(
    await db.execute(sql`
      select ${setExpr} as set_id, st.detail->>'task' as task, st.detail->>'provider' as provider,
             st.detail->>'model' as model, st.detail->>'serviceTier' as service_tier,
             count(*) as calls, count(*) filter (where not st.success) as failed,
             coalesce(sum((st.detail->'usage'->>'inputTokens')::bigint), 0) as input,
             coalesce(sum((st.detail->'usage'->>'outputTokens')::bigint), 0) as output,
             coalesce(sum((st.detail->'usage'->>'cacheReadTokens')::bigint), 0) as cache_read,
             coalesce(sum((st.detail->'usage'->>'cacheWriteTokens')::bigint), 0) as cache_write
      from stage_timings st left join files f on f.id = st.file_id
      where st.stage = 'llm.call' and ${scope}
      group by 1, 2, 3, 4, 5
    `),
  )

  const legacyLlm = rowsOf<LegacyLlmRow>(
    await db.execute(sql`
      select ${setExpr} as set_id, st.stage, count(*) as calls
      from stage_timings st left join files f on f.id = st.file_id
      where st.stage in ('rehearsal.vlm', 'ocr.vision') and ${scope}
        and st.recorded_at < (select coalesce(min(recorded_at), 'infinity') from stage_timings where stage = 'llm.call')
      group by 1, 2
    `),
  )

  const syncRows = rowsOf<SyncRow>(
    await db.execute(sql`
      select ${setExpr} as set_id, st.detail->'machine' as machine,
             count(*) as runs, count(*) filter (where not st.success) as failed,
             sum(st.duration_ms) as busy_ms
      from stage_timings st left join files f on f.id = st.file_id
      where st.stage = 'external.sync' and ${scope}
      group by 1, 2
    `),
  )
  const voicesRows = rowsOf<SyncRow>(
    await db.execute(sql`
      select ids.set_id, st.detail->'machine' as machine,
             count(*) as runs, count(*) filter (where not st.success) as failed,
             sum(st.duration_ms::float / greatest(1, jsonb_array_length(st.detail->'noteSetIds'))) as busy_ms
      from stage_timings st
      cross join lateral jsonb_array_elements_text(st.detail->'noteSetIds') as ids(set_id)
      where st.stage = 'external.voices' and ${voicesScope}
      group by 1, 2
    `),
  )

  // Reading music (`omr.page`): one row per page the OMR service read.
  const omrRows = rowsOf<OmrRow>(
    await db.execute(sql`
      select ${setExpr} as set_id, st.detail->'machine' as machine,
             count(*) as pages, sum(st.duration_ms) as busy_ms
      from stage_timings st left join files f on f.id = st.file_id
      where st.stage = 'omr.page' and ${scope}
      group by 1, 2
    `),
  )
  const [omrWindow] = rowsOf<{ busy_ms: number | null }>(
    await db.execute(sql`
      select sum(duration_ms) as busy_ms from stage_timings
      where stage = 'omr.page' and ${inWindow("stage_timings")}
    `),
  )

  // Fleet overhead is a property of the window, not of a set: every boot in
  // the window against every page worked in it.
  const lifeRows = rowsOf<LifeRow>(
    await db.execute(sql`
      select detail->'machine' as machine, count(*) as boots, sum(duration_ms) as life_ms,
             coalesce(sum((detail->>'pagesProcessed')::int), 0) as pages
      from stage_timings
      where stage = 'machine.life' and ${inWindow("stage_timings")}
      group by 1
    `),
  )
  const windowBusy = rowsOf<{ busy_ms: number; concurrency: number; machine: PricedMachine | null }>(
    await db.execute(sql`
      select sum(duration_ms) as busy_ms, coalesce((detail->>'concurrency')::int, 1) as concurrency,
             detail->'machine' as machine
      from stage_timings
      where stage = 'worker.page' and ${inWindow("stage_timings")}
      group by 2, 3
    `),
  )

  const workerLifeMs = lifeRows
    .filter((r) => (r.machine?.group ?? "") === "worker")
    .reduce((a, r) => a + num(r.life_ms), 0)
  const workerBoots = lifeRows
    .filter((r) => (r.machine?.group ?? "") === "worker")
    .reduce((a, r) => a + num(r.boots), 0)
  const workerBusyMs = windowBusy
    .filter((r) => (r.machine?.group ?? "") === "worker")
    .reduce((a, r) => a + num(r.busy_ms) / Math.max(1, num(r.concurrency)), 0)
  /** Billed machine seconds per busy second. 1 = no overhead measured yet. */
  const overheadFactor = workerLifeMs > 0 && workerBusyMs > 0 ? workerLifeMs / workerBusyMs : null

  // The OMR machine reads one page at a time, so it cannot be busy longer
  // than it lives: a factor under 1 means a life row is missing (a killed
  // machine writes none), and is not applied.
  const omrLife = lifeRows.filter((r) => (r.machine?.group ?? "") === "omr")
  const omrLifeMs = omrLife.reduce((a, r) => a + num(r.life_ms), 0)
  const omrBusyMs = num(omrWindow?.busy_ms)
  const omrOverheadFactor = omrLifeMs > 0 && omrBusyMs > 0 ? Math.max(1, omrLifeMs / omrBusyMs) : null

  const sets: SetCost[] = setRows.map((s) => {
    const measured = pageCompute.filter((r) => r.set_id === s.id)
    const legacy = legacyCompute.find((r) => r.set_id === s.id)
    const phase2 = noteSetCompute.find((r) => r.set_id === s.id)

    const measuredSec = measured.reduce((a, r) => a + num(r.busy_ms) / Math.max(1, num(r.concurrency)) / 1000, 0)
    const measuredUsd = measured.reduce(
      (a, r) => a + (num(r.busy_ms) / Math.max(1, num(r.concurrency)) / 1000) * flyUsdPerSecond(r.machine ?? {}),
      0,
    )
    const legacySec = num(legacy?.busy_ms) / 1000
    const phase2Sec = num(phase2?.busy_ms) / 1000
    const factor = overheadFactor ?? 1
    const computeSec = measuredSec + legacySec + phase2Sec
    const computeUsd = (measuredUsd + (legacySec + phase2Sec) * WORKER_USD_PER_SECOND) * factor

    const llm = llmRows.filter((r) => r.set_id === s.id)
    let llmUsd = 0
    let llmUnpriced = 0
    for (const r of llm) {
      const usd = tokensUsd(r.model ?? undefined, {
        input: num(r.input),
        output: num(r.output),
        cacheRead: num(r.cache_read),
        cacheWrite: num(r.cache_write),
      }, r.service_tier ?? undefined)
      if (usd === null) llmUnpriced += num(r.calls)
      else llmUsd += usd
    }
    const legacyVlmCalls = legacyLlm.filter((r) => r.set_id === s.id).reduce((a, r) => a + num(r.calls), 0)
    const syncs = syncRows.filter((r) => r.set_id === s.id)
    const sync = syncCost([...syncs, ...voicesRows.filter((r) => r.set_id === s.id)])
    const omr = omrCost(omrRows.filter((r) => r.set_id === s.id))
    const omrUsd = omr.usd * (omrOverheadFactor ?? 1)
    const totalUsd = computeUsd + llmUsd + sync.usd + omrUsd
    return {
      id: s.id,
      orgId: s.org_id,
      title: s.title ?? "",
      createdAt: s.created_at,
      pages: num(s.pages),
      computeSec,
      computeUsd,
      computeEstimated: legacySec > 0 && measured.length === 0,
      llmCalls: llm.reduce((a, r) => a + num(r.calls), 0),
      llmFailed: llm.reduce((a, r) => a + num(r.failed), 0),
      llmTokensIn: llm.reduce((a, r) => a + num(r.input) + num(r.cache_read) + num(r.cache_write), 0),
      llmTokensOut: llm.reduce((a, r) => a + num(r.output), 0),
      llmUsd,
      llmUnpriced,
      legacyVlmCalls,
      syncRuns: syncs.reduce((a, r) => a + num(r.runs), 0),
      syncFailed: syncs.reduce((a, r) => a + num(r.failed), 0),
      syncSec: sync.sec,
      syncUsd: sync.usd,
      omrPages: omr.pages,
      omrSec: omr.sec,
      omrUsd,
      totalUsd,
      nokPerPage: num(s.pages) > 0 ? (totalUsd * USD_NOK) / num(s.pages) : null,
    }
  })

  // Rows whose set no longer exists (deleted, or merged away with its pages
  // moved) still cost money: report them as one line so nothing is dropped.
  const known = new Set(setRows.map((s) => s.id))
  const orphanComputeSec =
    pageCompute.filter((r) => !known.has(r.set_id)).reduce((a, r) => a + num(r.busy_ms) / Math.max(1, num(r.concurrency)) / 1000, 0) +
    legacyCompute.filter((r) => !known.has(r.set_id)).reduce((a, r) => a + num(r.busy_ms) / 1000, 0) +
    noteSetCompute.filter((r) => !known.has(r.set_id)).reduce((a, r) => a + num(r.busy_ms) / 1000, 0)
  const orphanLlm = llmRows.filter((r) => r.set_id === null || !known.has(r.set_id))
  const orphanLlmUsd = orphanLlm.reduce((a, r) => {
    const usd = tokensUsd(r.model ?? undefined, {
      input: num(r.input),
      output: num(r.output),
      cacheRead: num(r.cache_read),
      cacheWrite: num(r.cache_write),
    }, r.service_tier ?? undefined)
    return a + (usd ?? 0)
  }, 0)
  const orphanSync = syncCost([...syncRows, ...voicesRows].filter((r) => !known.has(r.set_id)))
  const orphanOmr = omrCost(omrRows.filter((r) => !known.has(r.set_id)))
  const orphans = {
    computeSec: orphanComputeSec,
    computeUsd: orphanComputeSec * WORKER_USD_PER_SECOND * (overheadFactor ?? 1),
    llmCalls: orphanLlm.reduce((a, r) => a + num(r.calls), 0),
    llmUsd: orphanLlmUsd,
    syncSec: orphanSync.sec,
    syncUsd: orphanSync.usd,
    omrSec: orphanOmr.sec,
    omrUsd: orphanOmr.usd * (omrOverheadFactor ?? 1),
  }
  const orphansUsd = orphans.computeUsd + orphans.llmUsd + orphans.syncUsd + orphans.omrUsd

  // Per task, model and tier, over the whole scope: the lever list for tuning.
  const byTask = new Map<string, { calls: number; failed: number; tokens: Tokens; usd: number | null }>()
  for (const r of llmRows) {
    const key = [r.task, r.provider, r.model ?? "?", r.service_tier].filter(Boolean).join(" · ")
    const cur = byTask.get(key) ?? { calls: 0, failed: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, usd: 0 }
    cur.calls += num(r.calls)
    cur.failed += num(r.failed)
    cur.tokens.input += num(r.input)
    cur.tokens.output += num(r.output)
    cur.tokens.cacheRead += num(r.cache_read)
    cur.tokens.cacheWrite += num(r.cache_write)
    const usd = tokensUsd(r.model ?? undefined, cur.tokens, r.service_tier ?? undefined)
    cur.usd = usd
    byTask.set(key, cur)
  }

  return {
    sets,
    deletedSets: { ...orphans, totalUsd: orphansUsd },
    fleet: {
      workerBoots,
      workerLifeSec: workerLifeMs / 1000,
      workerBusySec: workerBusyMs / 1000,
      overheadFactor,
      omrBoots: omrLife.reduce((a, r) => a + num(r.boots), 0),
      omrLifeSec: omrLifeMs / 1000,
      omrBusySec: omrBusyMs / 1000,
      omrOverheadFactor,
    },
    life: lifeRows,
    llmByTask: byTask,
    legacyVlmCalls: legacyLlm.reduce((a, r) => a + num(r.calls), 0),
  }
}
