/**
 * POST /api/ingest/external/bulk/confirm: the answer to a bulk upload that
 * waits for one (lib/external/bulk-sync.ts). Queues every set of the run and
 * returns at once (202) with `queued` and `rejected`, like
 * `POST /api/ingest/external`. Given from `/notesett` or from the header's
 * activity pill, by any member.
 *
 * Body: `{ runId, createVoices, targets }`: the voice keys to create, and for
 * each set id the entry its first upload goes into (null or absent: a new
 * one). Only what the stored question offered counts (`bulkAnswer`).
 * 409 `GONE` when the run no longer waits (answered or cancelled meanwhile).
 */
import { memberGuard, getOrgId } from "@/lib/auth"
import { answerBulkRun } from "@/lib/external/bulk-sync"
import type { EntryTargets } from "@/app/_components/external-sync"

export async function POST(request: Request): Promise<Response> {
  const forbidden = await memberGuard()
  if (forbidden) return forbidden

  const body = (await request.json().catch(() => ({}))) as {
    runId?: unknown
    createVoices?: unknown
    targets?: unknown
  }
  if (typeof body.runId !== "string" || !body.runId) {
    return Response.json({ error: "Missing runId" }, { status: 400 })
  }
  const createVoices = Array.isArray(body.createVoices)
    ? body.createVoices.filter((k): k is string => typeof k === "string").slice(0, 200)
    : []
  const targets: EntryTargets = {}
  if (typeof body.targets === "object" && body.targets !== null) {
    for (const [id, target] of Object.entries(body.targets)) {
      targets[id] = typeof target === "string" ? target : null
    }
  }

  const result = await answerBulkRun(await getOrgId(), body.runId, createVoices, targets)
  if (!result) {
    return Response.json({ error: "The bulk upload no longer waits for an answer", code: "GONE" }, { status: 409 })
  }
  return Response.json(result, { status: 202 })
}
