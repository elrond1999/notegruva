/**
 * The stored bulk upload to the portal (lib/external/bulk-sync.ts): "Last opp
 * alle godkjente" on `/notesett`, or the ticked sets.
 *
 * - `POST` starts the check of every set together and returns at once (202):
 *   `{ run, rejected }`. Body: `{ noteSetIds, pages? }`, the ids in upload
 *   order. A set that could not be uploaded anyway is left out and listed in
 *   `rejected`. 409 `BUSY` with the open `run` when the org already has one.
 * - `GET` answers the org's run, `{ run }`, null when there is none. The
 *   pages poll it while a run is checked or waits for an answer.
 * - `DELETE ?runId=` drops a run: cancel a check or a question, or clear a
 *   failure.
 *
 * The answer to a run that waits is `POST /api/ingest/external/bulk/confirm`.
 * Spec: `docs/spec.md` (*Synchronization* → *The stored bulk run*).
 */
import { and, eq, inArray } from "drizzle-orm"
import { db } from "@/db/index"
import { noteSets } from "@/db/schema"
import { memberGuard, getOrgId } from "@/lib/auth"
import { cancelBulkRun, readOrgBulkRun, startBulkCheck } from "@/lib/external/bulk-sync"
import { syncRejection, type QueueRejection } from "@/lib/external/sync-queue"
import { readSyncPages } from "@/lib/external/types"

const MAX_SETS = 200

export async function GET(): Promise<Response> {
  return Response.json({ run: await readOrgBulkRun(await getOrgId()) })
}

export async function POST(request: Request): Promise<Response> {
  const forbidden = await memberGuard()
  if (forbidden) return forbidden

  const body = (await request.json().catch(() => ({}))) as { noteSetIds?: unknown; pages?: unknown }
  const ids = Array.isArray(body.noteSetIds)
    ? [...new Set(body.noteSetIds.filter((id): id is string => typeof id === "string" && id.length > 0))].slice(
        0,
        MAX_SETS,
      )
    : []
  if (ids.length === 0) return Response.json({ error: "Missing noteSetIds" }, { status: 400 })
  const pages = readSyncPages(body.pages)

  const orgId = await getOrgId()
  const rows = await db.query.noteSets.findMany({
    where: and(inArray(noteSets.id, ids), eq(noteSets.orgId, orgId)),
  })
  const byId = new Map(rows.map((r) => [r.id, r]))
  // The same preconditions as queueing: no point in checking a set that
  // could not be uploaded anyway.
  const rejected: QueueRejection[] = []
  const accepted: typeof rows = []
  for (const id of ids) {
    const row = byId.get(id)
    const rejection =
      row && (row.externalIngestStatus === "queued" || row.externalIngestStatus === "running")
        ? { noteSetId: id, code: "BUSY", error: "The note set is already being uploaded" }
        : await syncRejection(id, row, pages)
    if (rejection) rejected.push(rejection)
    else if (row) accepted.push(row)
  }
  if (accepted.length === 0) {
    const first = rejected[0]
    const status = first.code === "NOT_FOUND" ? 404 : first.code === "BUSY" ? 409 : 400
    return Response.json({ error: first.error, code: first.code, rejected }, { status })
  }

  const run = await startBulkCheck(orgId, accepted, pages)
  if (!run) {
    return Response.json(
      { error: "A bulk upload is already open", code: "BUSY", run: await readOrgBulkRun(orgId) },
      { status: 409 },
    )
  }
  return Response.json({ run, rejected }, { status: 202 })
}

export async function DELETE(request: Request): Promise<Response> {
  const forbidden = await memberGuard()
  if (forbidden) return forbidden
  const runId = new URL(request.url).searchParams.get("runId")
  if (!runId) return Response.json({ error: "Missing runId" }, { status: 400 })
  await cancelBulkRun(await getOrgId(), runId)
  return Response.json({ ok: true })
}
