import { execFile } from "node:child_process"
import { resolve } from "node:path"
import { and, eq, sql } from "drizzle-orm"
import { aiAllowed, createOpenAiVlmProvider } from "@notegruva/vlm"
import { db } from "@/db"
import { noteSets, studioVersions as versions } from "@/db/schema"
import { withOrgFeature } from "@/lib/org-features"
import { getStorage } from "@/lib/storage"
import { tokensUsd, USD_NOK } from "@/lib/metrics/cost-prices"
import { prompt, transcript } from "@/app/api/notestudio/read/transcript"
import { readerBlock, voices } from "./library"
import { combinePages, scoreResponse, measureCount } from "./xml"

const scorePrompt =
  prompt.replace("one scanned band part", "all instruments of a scanned conductor score") +
  ' For this score, wrap the result as {"parts":[...]} using the above schema for each printed instrument in top-to-bottom order, combining successive systems. Add a name and integer shift (semitones from written to concert pitch) to each. Keep identical bar counts. Use the same labels for abbreviated names. Never combine staves belonging to different instruments.'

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
async function run(row: Row, org: string) {
  const active = and(eq(versions.id, row.id), eq(versions.status, "reading"))
  const results: string[] = [],
    details: unknown[] = []
  let cost: number | null = 0
  try {
    for (const page of row.pages) {
      const data = await voices(row.setId, org)
      const voice = data?.list.find((v) => v.id === row.voice)
      if (
        !data ||
        !voice ||
        JSON.stringify(row.pages) !== JSON.stringify(voice.pages) ||
        (await readerBlock(org, row.source))
      )
        throw Error("changed")
      const image = await getStorage(data.set.storageMode).read(page, "cleaned")
      if (row.source === "homr") results.push(await homr(image))
      else {
        const reply = await withOrgFeature(org, "ai", async () => {
          if (!aiAllowed()) throw Error("disabled")
          return createOpenAiVlmProvider("studio").transcribe({
            image,
            prompt: voice.score ? scorePrompt : prompt,
            maxTokens: voice.score ? 24000 : 10500,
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
        details.push({ model: reply.model, usage: u, usd })
        if (!reply.text) throw Error("unreadable")
        results.push(voice.score ? scoreResponse(reply.text) : transcript(reply.text))
      }
      const done = results.length === row.pages.length
      const xml = done ? combinePages(results, voice) : null
      const saved = await db
        .update(versions)
        .set({
          progress: results.length,
          cost,
          details,
          touchedAt: new Date(),
          ...(xml ? { xml, bars: measureCount(xml), status: "ready" } : {}),
        })
        .where(active)
        .returning({ id: versions.id })
      if (!saved.length) return
    }
  } catch (e) {
    const reason =
      e instanceof Error && e.message === "Flere stemmer"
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

// Take a job once. Lost claims may already have incurred a charge.
export async function drain() {
  await db.execute(
    sql`update studio_versions set status='failed' where status='reading' and touched_at < now() - interval '10 minutes'`,
  )
  for (;;) {
    const row = await db.transaction(async (tx) => {
      const [job] = await tx
        .select({ version: versions, org: noteSets.orgId })
        .from(versions)
        .innerJoin(noteSets, eq(noteSets.id, versions.setId))
        .where(eq(versions.status, "queued"))
        .orderBy(versions.createdAt)
        .limit(1)
        .for("update", { skipLocked: true })
      if (!job) return null
      await tx
        .update(versions)
        .set({ status: "reading", touchedAt: new Date() })
        .where(eq(versions.id, job.version.id))
      return job
    })
    if (!row) return
    await run(row.version, row.org)
  }
}
const state = globalThis as typeof globalThis & { studioRunning?: boolean; studioTimer?: NodeJS.Timeout }
export function kick() {
  if (state.studioRunning) return
  state.studioRunning = true
  void drain()
    .catch(() => console.warn("Notestudio queue unavailable"))
    .finally(() => {
      state.studioRunning = false
    })
}
export function startStudio() {
  if (state.studioTimer) return
  state.studioTimer = setInterval(kick, 30000)
  state.studioTimer.unref()
  kick()
}
