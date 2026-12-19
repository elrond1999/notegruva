import { enrich, readMarks, enrichmentPrompt } from "./enrich"
import { pageSubset } from "./types"
import { execFile } from "node:child_process"
import { resolve } from "node:path"
import { and, eq, sql, not, inArray, type SQL } from "drizzle-orm"
import { aiAllowed, createOpenAiVlmProvider } from "@notegruva/vlm"
import { maxFleet } from "@/lib/ingest-fanout"
import { holdBusy, notePageDone } from "@/lib/process-busy"
import { db } from "@/db"
import { noteSets, studioVersions as versions } from "@/db/schema"
import { withOrgFeature } from "@/lib/org-features"
import { getStorage } from "@/lib/storage"
import { tokensUsd, USD_NOK } from "@/lib/metrics/cost-prices"
import { transcript } from "@/app/api/notestudio/read/transcript"
import { readerBlock, voices, homrParent } from "./library"
import { cleanHomrPage, combinePages, scoreResponse, measureCount } from "./xml"
import { cachedPage, fingerprint, instructions, type PagePlan } from "./reuse"

function homr(image: Buffer) {
  return new Promise<string>((ok, fail) => {
    const child = execFile(
      process.env.STUDIO_HOMR_PYTHON!,
      [resolve(process.cwd(), "../omr/studio.py")],
      {
        timeout: 180000,
        maxBuffer: 4000000,
        encoding: "utf8",
        killSignal: "SIGKILL",
        env: {
          NODE_ENV: process.env.NODE_ENV,
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          PYTHONPATH: process.env.STUDIO_HOMR_PATH,
          OPENBLAS_NUM_THREADS: "1",
          OMP_NUM_THREADS: "2",
        },
      },
      (error, stdout) => (error ? fail(Error("homr")) : ok(stdout)),
    )
    child.stdin?.on("error", () => fail(Error("homr"))).end(image)
  })
}
type Row = typeof versions.$inferSelect
async function run(row: Row, org: string, progress?: () => void) {
  const active = and(eq(versions.id, row.id), eq(versions.status, "reading"))
  const results: string[] = [],
    details: Record<string, unknown>[] = []
  let cost: number | null = 0
  try {
    const subset = row.details as { assigned?: string[]; plan?: PagePlan[]; parent?: string }
    const plan: PagePlan[] = Array.isArray(row.details) ? row.details : (subset?.plan ?? [])
    if (plan.length && plan.length !== row.pages.length) throw Error("changed")
    const hybrid = row.source === "hybrid"
    const parent =
      hybrid && subset?.parent ? await homrParent(row.setId, row.voice, row.pages, subset.parent) : null
    if (hybrid && (!plan.length || (subset?.parent && !parent))) throw Error("changed")
    const marks: { offset: number; length: number; marks: unknown[] }[] = []
    const drums = /percussion|slagverk|drum|trommer/i.test(row.name) && !/mallet|melodisk/i.test(row.name)
    let offset = 0
    for (const [index, page] of row.pages.entries()) {
      const data = await voices(row.setId, org)
      const assigned = data?.list.find((v) => v.id === row.voice)
      if (
        !data ||
        !assigned ||
        !pageSubset(assigned.pages, row.pages) ||
        JSON.stringify(subset?.assigned ?? row.pages) !== JSON.stringify(assigned.pages) ||
        (hybrid && !parent && (await readerBlock(org, "homr"))) ||
        (await readerBlock(org, row.source))
      )
        throw Error("changed")
      const voice = { ...assigned, pages: row.pages }
      const image = await getStorage(data.set.storageMode).read(page, "cleaned")
      const entry = plan[index]
      const hash = fingerprint(image, voice, index, entry?.target)
      if (entry && hash !== entry.hash) throw Error("changed")
      if (row.source === "homr") results.push(cleanHomrPage(await homr(image)))
      else if (entry?.reuse) {
        results.push(await cachedPage(row.setId, voice.id, entry))
        details.push({ ...entry, usd: 0 })
      } else {
        const base = hybrid ? (parent ?? cleanHomrPage(await homr(image))) : ""
        const prompt = hybrid
          ? enrichmentPrompt(base, index, row.pages.length, !!parent, drums)
          : instructions(voice, entry?.target, index)
        const reply = await withOrgFeature(org, "ai", async () => {
          if (!aiAllowed()) throw Error("disabled")
          return createOpenAiVlmProvider("studio").transcribe({
            image,
            prompt,
            maxTokens: hybrid ? 4500 : voice.score ? 24000 : 10500,
          })
        })
        const u = reply.usage
        const usd =
          u &&
          tokensUsd(
            reply.model,
            {
              input: u.inputTokens,
              output: u.outputTokens,
              cacheRead: u.cacheReadTokens ?? 0,
              cacheWrite: u.cacheWriteTokens ?? 0,
            },
            reply.serviceTier,
          )
        cost = usd == null || cost === null ? null : cost + usd * USD_NOK
        details.push({
          hash,
          parent: subset?.parent,
          target: entry?.target,
          model: reply.model,
          usage: u,
          usd,
        })
        if (!reply.text) throw Error("unreadable")
        if (hybrid) {
          const length = measureCount(base)
          marks.push({ offset: parent ? 0 : offset, length, marks: readMarks(reply.text) })
          offset += length
          results.push(base)
        } else results.push(voice.score ? scoreResponse(reply.text) : transcript(reply.text))
      }
      const done = results.length === row.pages.length
      // Keep multi-page fragments only once the entire voice is ready.
      if (done && row.source === "openai" && row.pages.length > 1) {
        for (const [i, detail] of details.entries()) detail.pageXml = results[i]
      }
      const combined = done ? (parent ?? combinePages(results, voice)) : null
      let xml = combined
      let reason: string | null = null
      if (combined && hybrid) {
        try {
          xml = enrich(combined, marks, drums)
        } catch (error) {
          if (parent || !(error instanceof Error) || error.message !== "empty") throw error
          reason = "Homr-utkastet er lagret. OpenAI fant ingen nye sikre markeringer."
        }
      }
      const saved = await db
        .update(versions)
        .set({
          progress: results.length,
          cost,
          details,
          touchedAt: new Date(),
          ...(xml ? { xml, reason, bars: measureCount(xml), status: "ready" } : {}),
        })
        .where(active)
        .returning({ id: versions.id })
      if (!saved.length) return
      progress?.()
    }
  } catch (e) {
    const reason =
      e instanceof Error && e.message === "empty"
        ? "Ingen nye sikre markeringer funnet. Den opprinnelige stemmen er uendret."
        : e instanceof Error && e.message === "changed"
          ? "Sidene eller tilgangen er endret. Se over bestillingen på nytt."
          : e instanceof Error && e.message === "Flere stemmer"
            ? "Leseren fant flere stemmer på én side. Kontroller skanningen."
            : "Kontroller sidene og lesemetoden før nytt forsøk."
    await db
      .update(versions)
      .set({
        status: "failed",
        reason,
        details,
        cost: row.source === "homr" ? 0 : details.length === row.pages.length ? cost : null,
      })
      .where(active)
  }
}

// Lock only the version. Other workers can claim voices from the same set.
async function claim(filter?: SQL) {
  return await db.transaction(async (tx) => {
    const [job] = await tx
      .select({ version: versions, org: noteSets.orgId })
      .from(versions)
      .innerJoin(noteSets, eq(noteSets.id, versions.setId))
      .where(and(eq(versions.status, "queued"), filter))
      .orderBy(versions.createdAt)
      .limit(1)
      .for("update", { skipLocked: true, of: versions })
    if (!job) return null
    await tx
      .update(versions)
      .set({ status: "reading", touchedAt: new Date() })
      .where(eq(versions.id, job.version.id))
    return job
  })
}

// A machine-local volume cannot be read by the temporary fleet.
function sharedHomr() {
  return and(
    eq(versions.source, "homr"),
    process.env.TIGRIS_BLOB_BUCKET?.trim() ? undefined : eq(noteSets.storageMode, "remote"),
  )!
}

export function claimHomr() {
  return claim(sharedHomr())
}

export async function tryHomr() {
  const row = await claimHomr()
  if (!row) return false
  const release = holdBusy()
  void run(row.version, row.org, notePageDone)
    .catch(() => console.warn("Homr worker unavailable"))
    .finally(() => {
      notePageDone()
      release()
    })
  return true
}

export async function homrDemand() {
  const [jobs] = await db
    .select({
      queued: sql<number>`count(*) filter (where ${versions.status} = 'queued')`.mapWith(Number),
      total: sql<number>`count(*)`.mapWith(Number),
      stale: sql<boolean>`min(${versions.createdAt}) < now() - interval '3 minutes'`,
    })
    .from(versions)
    .innerJoin(noteSets, eq(noteSets.id, versions.setId))
    .where(and(sharedHomr(), inArray(versions.status, ["queued", "reading"])))
  return {
    target: jobs.queued ? Math.min(maxFleet(), jobs.total) : 0,
    stalled: jobs.queued > 0 && jobs.queued === jobs.total && jobs.stale,
  }
}

async function scaleHomr() {
  const { getEphemeralFleet } = await import("@/lib/ephemeral-workers")
  const fleet = getEphemeralFleet()
  if (!fleet) return false
  const { target, stalled } = await homrDemand()
  if (!target) return true
  const ok = await fleet.ensureQueued(target, async () => (await homrDemand()).target)
  return ok && !stalled
}

// Lost claims may already have incurred a charge. Never automatically replay them.
export async function drain(filter?: SQL) {
  await db.execute(
    sql`update studio_versions set status='failed' where status='reading' and touched_at < now() - interval '10 minutes'`,
  )
  for (;;) {
    const row = await claim(filter)
    if (!row) return
    await run(row.version, row.org)
  }
}
const state = globalThis as typeof globalThis & {
  studioRunning?: boolean
  studioTimer?: NodeJS.Timeout
  studioScaling?: boolean
}
function webDrain(filter?: SQL) {
  if (state.studioRunning) return
  state.studioRunning = true
  void drain(filter)
    .catch(() => console.warn("Notestudio queue unavailable"))
    .finally(() => {
      state.studioRunning = false
    })
}
export function kick() {
  if (process.env.STUDIO_HOMR_WORKERS !== "true") return webDrain()
  // Scale even when the web reader is busy with a long paid job.
  if (state.studioScaling) return
  state.studioScaling = true
  void scaleHomr()
    .catch(() => false)
    .then((available) => {
      state.studioScaling = false
      webDrain(available ? not(sharedHomr()) : undefined)
    })
}
export function startStudio() {
  if (state.studioTimer) return
  state.studioTimer = setInterval(kick, 30000)
  state.studioTimer.unref()
  kick()
}
