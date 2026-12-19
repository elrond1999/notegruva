import { isSyncLocked } from "@/lib/sync-lock"
import { pageSubset } from "@/lib/studio/types"
import { createHash, randomUUID } from "node:crypto"
import { and, eq } from "drizzle-orm"
import { db } from "@/db"
import { studioVersions as versions, noteSets } from "@/db/schema"
import { directorGuard, getOrgIdOrNull, isDirector } from "@/lib/auth"
import { library, voices, readerBlock, homrParent } from "@/lib/studio/library"
import { planVoice } from "@/lib/studio/reuse"
import { kick } from "@/lib/studio/queue"
import { parseScore, cleanXML, measureCount } from "@/lib/studio/xml"

const headers = { "Cache-Control": "private, no-store" }
const fail = (status: number) => new Response(null, { status, headers })
export async function GET(request: Request) {
  if (process.env.NOTESTUDIO_ENABLED !== "true") return fail(404)
  const org = await getOrgIdOrNull()
  if (!org) return fail(403)
  const params = new URL(request.url).searchParams
  const id = params.get("set") || ""
  const version = params.get("version")
  if (version) {
    const [row] = await db
      .select({ xml: versions.xml })
      .from(versions)
      .innerJoin(noteSets, eq(noteSets.id, versions.setId))
      .where(
        and(
          eq(versions.setId, id),
          eq(versions.id, version),
          eq(noteSets.orgId, org),
          eq(versions.status, "ready"),
        ),
      )
    if (!row?.xml) return fail(404)
    return new Response(row.xml, {
      headers: { ...headers, "Content-Type": "application/vnd.recordare.musicxml+xml" },
    })
  }
  const data = await library(id, org, await isDirector())
  return data ? Response.json(data, { headers }) : fail(404)
}

export async function POST(request: Request) {
  if (process.env.NOTESTUDIO_ENABLED !== "true") return fail(404)
  if (
    !process.env.APP_URL ||
    request.headers.get("origin") !== new URL(process.env.APP_URL).origin ||
    request.headers.get("X-Notegruva-Reader") !== "studio" ||
    request.headers.get("content-type") !== "application/json"
  )
    return fail(403)

  const org = await getOrgIdOrNull()
  if (!org) return fail(403)
  const body = await request.json().catch(() => null)
  if (typeof body?.set !== "string") return fail(400)
  if (body.action !== "suggest") {
    const denied = await directorGuard()
    if (denied) return denied
  }
  const data = await voices(body.set, org)
  if (!data) return fail(404)
  const setId = data.set.id
  if (body.action === "rename") {
    const title = typeof body.title === "string" ? body.title.trim() : ""
    if (!title || title.length > 300 || /[\r\n]/.test(title)) return fail(400)
    const { updateNoteSetMetadata } = await import("@/app/notesett/[id]/actions")
    const { NoteSetLockedError, NoteSetNotFoundError } = await import("@/lib/note-set-access")
    try {
      await updateNoteSetMetadata(setId, { title })
      return Response.json({ title }, { headers })
    } catch (error) {
      if (error instanceof NoteSetLockedError) return fail(423)
      if (error instanceof NoteSetNotFoundError) return fail(404)
      throw error
    }
  }
  if (body.action === "suggest") {
    if (typeof body.parent !== "string") return fail(400)
    const parent = await db.query.studioVersions.findFirst({
      where: and(eq(versions.id, body.parent), eq(versions.setId, setId), eq(versions.status, "ready")),
      columns: { voice: true, name: true, pages: true },
    })
    if (!parent || parent.voice === "score") return fail(404)
    try {
      const xml = cleanXML(body.xml)
      await db.insert(versions).values({
        ...parent,
        setId,
        id: randomUUID(),
        xml,
        bars: measureCount(xml),
        source: "suggestion",
        details: { parent: body.parent },
      })
    } catch {
      return fail(422)
    }
    return Response.json({ ok: true }, { headers })
  }
  if (body.action === "approve" && typeof body.id === "string") {
    const target = await db.query.studioVersions.findFirst({
      where: and(eq(versions.setId, setId), eq(versions.id, body.id), eq(versions.status, "ready")),
      columns: { voice: true },
    })
    if (!target) return fail(404)
    await db.transaction(async (tx) => {
      await tx.select({ id: noteSets.id }).from(noteSets).where(eq(noteSets.id, setId)).for("update")
      await tx
        .update(versions)
        .set({ approved: false })
        .where(and(eq(versions.setId, setId), eq(versions.voice, target.voice)))
      await tx.update(versions).set({ approved: true }).where(eq(versions.id, body.id))
    })
    return Response.json({ ok: true }, { headers })
  }
  if (body.action === "correct") {
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 40) return fail(400)
    const rows: (typeof versions.$inferInsert & {
      id: string
      pages: string[]
      details: { parent: string }
    })[] = []
    const seen = new Set<string>()
    try {
      for (const item of body.items) {
        if (!item || typeof item.parent !== "string" || seen.has(item.voice) || item.voice === "score")
          return fail(400)
        const voice = data.list.find((v) => v.id === item.voice && !v.score)
        if (!voice) return fail(409)
        seen.add(voice.id)
        const xml = cleanXML(item.xml)
        if (parseScore(xml).getElementsByTagName("part").length !== 1) return fail(422)
        rows.push({
          id: randomUUID(),
          setId,
          voice: voice.id,
          name: voice.name,
          xml,
          source: "manual",
          approved: true,
          bars: measureCount(xml),
          pages: voice.pages,
          details: { parent: item.parent },
        })
      }
    } catch {
      return fail(422)
    }
    return db.transaction(async (tx) => {
      const [set] = await tx
        .select({ status: noteSets.externalIngestStatus })
        .from(noteSets)
        .where(and(eq(noteSets.id, setId), eq(noteSets.orgId, org)))
        .for("update")
      if (!set) return fail(404)
      if (isSyncLocked(set.status)) return fail(423)
      for (const [i, row] of rows.entries()) {
        const prior = await tx
          .select({
            id: versions.id,
            approved: versions.approved,
            pages: versions.pages,
            bars: versions.bars,
            source: versions.source,
          })
          .from(versions)
          .where(and(eq(versions.setId, setId), eq(versions.voice, row.voice), eq(versions.status, "ready")))
        const parent = prior.find((r) => r.id === row.details.parent)
        if (
          !parent ||
          !pageSubset(row.pages, parent.pages) ||
          (parent.bars !== row.bars &&
            !(
              ["homr", "hybrid"].includes(parent.source) &&
              parent.bars &&
              row.bars &&
              parent.bars > row.bars &&
              parent.bars - row.bars <= 8
            )) ||
          (prior.find((r) => r.approved)?.id ?? null) !== body.items[i].approved
        )
          return fail(409)
        row.pages = parent.pages
      }
      for (const row of rows)
        await tx
          .update(versions)
          .set({ approved: false })
          .where(and(eq(versions.setId, setId), eq(versions.voice, row.voice), eq(versions.approved, true)))
      await tx.insert(versions).values(rows)
      return Response.json({ ids: rows.map((r) => r.id) }, { headers })
    })
  }
  if (body.action === "save") {
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 40) return fail(400)
    const rows = []
    try {
      for (const item of body.items) {
        if (
          typeof item.name !== "string" ||
          !item.name.trim() ||
          item.name.length > 160 ||
          typeof item.voice !== "string"
        )
          return fail(400)
        const v = data.list.find((x) => x.id === item.voice)
        if (!v && item.voice !== "score" && !/^extra:[a-f0-9-]{36}$/.test(item.voice)) return fail(400)
        const xml = cleanXML(item.xml)
        rows.push({
          id: randomUUID(),
          setId,
          voice: item.voice,
          name: v?.name || item.name.trim(),
          source: "manual",
          xml,
          bars: measureCount(xml),
          pages: v?.pages ?? [],
        })
      }
    } catch {
      return fail(422)
    }
    try {
      await db.insert(versions).values(rows)
    } catch {
      return fail(500)
    }
    return Response.json({ ok: true }, { headers })
  }
  const preview = body.action === "quote"
  if (
    (!preview && (body.action !== "order" || body.confirmed !== true)) ||
    !["openai", "homr", "hybrid"].includes(body.source) ||
    typeof body.token !== "string" ||
    !/^[0-9a-f-]{36}$/.test(body.token) ||
    !Array.isArray(body.selection) ||
    !body.selection.length ||
    body.selection.length > data.list.length
  )
    return fail(400)
  if (await readerBlock(org, body.source)) return fail(403)
  const hybrid = body.source === "hybrid"
  if (
    hybrid &&
    body.selection.some((item: { parent?: string }) => !item?.parent) &&
    (await readerBlock(org, "homr"))
  )
    return fail(403)
  const target = body.target
  if (
    target !== undefined &&
    (body.source !== "openai" || !Number.isInteger(target) || target < 1 || target > 12000)
  )
    return fail(400)
  const jobs = []
  const selected = []
  const seen = new Set<string>()
  const summary = []
  const digest = createHash("sha256").update(
    JSON.stringify([setId, body.source, body.token, target, body.force === true]),
  )
  for (const item of body.selection) {
    const v = data.list.find((x) => x.id === item?.id)
    if (
      !v ||
      ((target || hybrid) && v.score) ||
      JSON.stringify(v.pages) !== JSON.stringify(item.pages) ||
      v.pages.some((p) => seen.has(p))
    )
      return fail(409)
    for (const id of v.pages) seen.add(id)
    if (item.include !== undefined && !pageSubset(v.pages, item.include)) return fail(409)
    const parent = hybrid ? item.parent : undefined
    if (
      parent !== undefined &&
      (typeof parent !== "string" ||
        !parent ||
        !(await homrParent(setId, v.id, item.include ?? v.pages, parent)))
    )
      return fail(409)
    selected.push({ ...v, parent, assigned: v.pages, pages: (item.include ?? v.pages) as string[] })
  }
  // Validate the entire selection before reading any blobs. Bound simultaneous
  // downloads while keeping the order stable for the quote and the dialog.
  for (let start = 0; start < selected.length; start += 4) {
    const batch = selected.slice(start, start + 4)
    const plans = await Promise.all(
      batch.map((v) =>
        body.source !== "homr"
          ? planVoice(setId, data.set.storageMode, v, hybrid || body.force === true, target)
          : { plan: [], complete: false },
      ),
    )
    for (const [i, v] of batch.entries()) {
      const id = createHash("sha256")
        .update(JSON.stringify([setId, body.token, v.id]))
        .digest("hex")
      const { plan, complete } = plans[i]
      digest.update(JSON.stringify([v.id, v.pages, v.assigned, plan, complete, v.parent]))
      summary.push({ id: v.id, reused: plan.filter((p) => p.reuse).length, complete })
      if (!complete)
        jobs.push({
          id,
          setId,
          voice: v.id,
          name: v.name,
          pages: v.pages,
          source: body.source,
          status: "queued",
          details: hybrid
            ? { parent: v.parent, assigned: v.assigned, plan }
            : v.assigned.length === v.pages.length
              ? plan
              : { assigned: v.assigned, plan },
        })
    }
  }
  const quote = digest.digest("hex")
  if (preview) return Response.json({ quote, summary }, { headers })
  if (body.source !== "homr" && body.quote !== quote) return fail(409)
  if (!jobs.length) return Response.json({ ok: true }, { headers })
  try {
    await db.insert(versions).values(jobs)
  } catch (error) {
    if ((error as { cause?: { code?: string } }).cause?.code === "23505") return fail(409)
    throw error
  }
  kick()
  return Response.json({ ok: true }, { status: 202, headers })
}
