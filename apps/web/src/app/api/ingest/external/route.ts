/**
 * POST /api/ingest/external — queue note sets for upload to the third-party
 * portal (currently Styreportalen) and return at once. A web machine runs the
 * queue (lib/external/sync-queue.ts), so the director can close the page; the
 * pages follow along with `GET /api/ingest/external/status`.
 *
 * Body: `{ sets: [{ noteSetId, targetExternalId?, sameAs? }], createVoices, pages? }`
 * (a bulk upload sends every set, in order), or one set as
 * `{ noteSetId, targetExternalId?, createVoices, pages? }`. `pages` is
 * `"approved"` (only parts whose every page is approved) or `"all"` (default).
 *
 * Spec: `docs/spec.md` (*Synchronization*) and `docs/specs/third-party-ingest.md`.
 */
import { memberGuard, getOrgId } from "@/lib/auth"
import { queueCheckedSyncs } from "@/lib/external/sync-queue"
import { readSyncPages } from "@/lib/external/types"

const MAX_SETS = 200

interface SetInput {
  noteSetId: string
  targetExternalId: string | null
  sameAs: string | null
}

export async function POST(request: Request): Promise<Response> {
  const forbidden = await memberGuard()
  if (forbidden) return forbidden

  const body = (await request.json().catch(() => ({}))) as {
    sets?: unknown
    noteSetId?: unknown
    targetExternalId?: unknown
    createVoices?: unknown
    pages?: unknown
  }
  const sets = readSets(body)
  const pages = readSyncPages(body.pages)
  if (sets.length === 0) {
    return Response.json({ error: "Missing noteSetId" }, { status: 400 })
  }
  // Voice keys the director confirmed in the check before the sync
  // (lib/external/sync-check.ts). Only keys: the sink recomputes names and groups
  // from the set's own pages, so nothing the client sends becomes a name.
  const createVoices = Array.isArray(body.createVoices)
    ? body.createVoices.filter((k): k is string => typeof k === "string").slice(0, 200)
    : []

  const { queued, rejected } = await queueCheckedSyncs(await getOrgId(), sets, createVoices, pages)

  if (queued.length === 0) {
    const first = rejected[0]
    const status = first.code === "NOT_FOUND" ? 404 : first.code === "BUSY" ? 409 : 400
    return Response.json({ error: first.error, code: first.code, queued, rejected }, { status })
  }
  return Response.json({ queued, rejected }, { status: 202 })
}

/** The sets in the body, either shape, ids checked. */
function readSets(body: {
  sets?: unknown
  noteSetId?: unknown
  targetExternalId?: unknown
}): SetInput[] {
  const raw: unknown[] = Array.isArray(body.sets)
    ? body.sets
    : body.noteSetId !== undefined
      ? [{ noteSetId: body.noteSetId, targetExternalId: body.targetExternalId }]
      : []
  const out: SetInput[] = []
  for (const item of raw.slice(0, MAX_SETS)) {
    const v = (item ?? {}) as Record<string, unknown>
    if (typeof v.noteSetId !== "string" || !v.noteSetId) continue
    if (out.some((s) => s.noteSetId === v.noteSetId)) continue
    out.push({
      noteSetId: v.noteSetId,
      // On a first upload, the existing entry to add to instead of making a
      // new one (`docs/specs/third-party-ingest-styreportalen.md#adding-to-an-existing-entry`).
      // Ignored once the set has an entry of its own.
      targetExternalId:
        typeof v.targetExternalId === "string" && /^[A-Za-z0-9]{10,40}$/.test(v.targetExternalId)
          ? v.targetExternalId
          : null,
      sameAs: typeof v.sameAs === "string" ? v.sameAs : null,
    })
  }
  return out
}
