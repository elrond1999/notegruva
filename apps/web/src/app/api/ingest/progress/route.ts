import { requireNoteSetOrgIdOrResponse } from "@/lib/note-set-access"
import { readNoteSetProgress } from "@/lib/note-set-progress"

/**
 * The set's page polls this while its pages are read or the set is analysed
 * (`lib/note-set-progress.ts`). A route and not a server action: Next runs a
 * tab's server actions one at a time, so a poll as an action would hold up
 * every save behind it. Body: `{ noteSetId, ids }`, the pages the tab still
 * waits for.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { noteSetId?: unknown; ids?: unknown }
  const noteSetId = typeof body.noteSetId === "string" ? body.noteSetId : null
  if (!noteSetId) return Response.json({ error: "Missing noteSetId" }, { status: 400 })
  const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === "string") : []

  const orgId = await requireNoteSetOrgIdOrResponse(noteSetId)
  if (orgId instanceof Response) return orgId

  return Response.json(await readNoteSetProgress(noteSetId, orgId, ids))
}
