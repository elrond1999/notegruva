/**
 * POST /api/ingest/external/check: start the check before one set's upload
 * to the portal and return at once (202). The server runs the check and
 * keeps its result on the set (lib/external/sync-check.ts), so the director
 * may leave the page: with nothing to choose the upload is queued, else the
 * check waits for their answer, which the set's page and the header's
 * activity pill both show. The pages follow it with
 * `GET /api/ingest/external/status`; the answer is `POST /api/ingest/external`.
 *
 * Body: `{ noteSetId, pages? }`. `pages` is `"approved"` (only parts whose
 * every page is approved) or `"all"` (default).
 *
 * Spec: `docs/spec.md` (*Synchronization* → *The stored check*).
 */
import { and, eq } from "drizzle-orm"
import { db } from "@/db/index"
import { noteSets } from "@/db/schema"
import { memberGuard, getOrgId } from "@/lib/auth"
import { hasPartToSend } from "@/lib/external/ingest-files"
import { startSyncCheck } from "@/lib/external/sync-check"
import { syncBlocker } from "@/lib/external/sync-queue"
import { readSyncPages } from "@/lib/external/types"

export async function POST(request: Request): Promise<Response> {
  const forbidden = await memberGuard()
  if (forbidden) return forbidden

  const body = (await request.json().catch(() => ({}))) as { noteSetId?: unknown; pages?: unknown }
  if (typeof body.noteSetId !== "string" || !body.noteSetId) {
    return Response.json({ error: "Missing noteSetId" }, { status: 400 })
  }
  const pages = readSyncPages(body.pages)

  const orgId = await getOrgId()
  const noteSet = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, body.noteSetId), eq(noteSets.orgId, orgId)),
  })
  if (!noteSet) {
    return Response.json({ error: "Note set not found", code: "NOT_FOUND" }, { status: 404 })
  }
  // The same preconditions as queueing: no point in checking a set that
  // could not be uploaded anyway.
  const blocker = await syncBlocker(noteSet)
  if (blocker) return Response.json(blocker, { status: 400 })
  if (pages === "approved" && !(await hasPartToSend(noteSet.id, pages))) {
    return Response.json({ error: "Ingen sider er godkjent", code: "NOTHING_APPROVED" }, { status: 400 })
  }

  if (!(await startSyncCheck(orgId, noteSet.id, pages))) {
    return Response.json(
      { error: "The note set is already being uploaded", code: "BUSY" },
      { status: 409 },
    )
  }
  return Response.json({ ok: true }, { status: 202 })
}
