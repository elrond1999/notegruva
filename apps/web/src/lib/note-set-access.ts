/**
 * Org-scoped access checks for note sets and their files.
 *
 * Note sets are a hard tenant boundary: the WorkOS org is stamped at creation
 * (`note_sets.org_id`, see lib/auth.ts getOrgId) and every session-reachable
 * read/write must verify the target belongs to the caller's org. The auth gate
 * (src/proxy.ts) only proves *a* session exists; these helpers prove the note
 * set belongs to *that* session's org.
 *
 * Out-of-org access is treated as "does not exist" (404 / notFound) so we never
 * leak that an id belongs to another org. Files carry no org of their own — they
 * are scoped transitively through their parent note set.
 *
 * The `requireEditable*` variants also refuse a set the Styreportalen sync
 * holds (lib/sync-lock.ts). Every action that changes a set or its pages
 * uses them; reads keep the plain checks.
 */
import { db } from "@/db/index"
import { noteSets, files } from "@/db/schema"
import { and, eq, inArray } from "drizzle-orm"
import { notFound } from "next/navigation"
import { getOrgId } from "@/lib/auth"
import { isSyncLocked, SYNC_LOCKED_MESSAGE } from "@/lib/sync-lock"

/** Thrown when a note set / file is absent or belongs to another org. Callers in
 *  route handlers and server actions map this to HTTP 404; page code should use
 *  the `*OrNotFound` variants which call Next's notFound() directly. */
export class NoteSetNotFoundError extends Error {
  constructor(message = "Note set not found") {
    super(message)
    this.name = "NoteSetNotFoundError"
  }
}

/** Thrown when a change is asked of a set the Styreportalen sync holds. */
export class NoteSetLockedError extends Error {
  constructor(message = SYNC_LOCKED_MESSAGE) {
    super(message)
    this.name = "NoteSetLockedError"
  }
}

/**
 * Assert the note set exists in the caller's org and return that org id. Throws
 * NoteSetNotFoundError otherwise. Use at the top of every session-reachable
 * server action / API route that takes a noteSetId.
 */
export async function requireNoteSetOrgId(noteSetId: string): Promise<string> {
  const orgId = await getOrgId()
  const row = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { id: true },
  })
  if (!row) throw new NoteSetNotFoundError()
  return orgId
}

/**
 * `requireNoteSetOrgId` for an action that changes the set: also throws
 * NoteSetLockedError while the sync holds it.
 */
export async function requireEditableNoteSet(noteSetId: string): Promise<string> {
  const orgId = await getOrgId()
  const row = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { externalIngestStatus: true },
  })
  if (!row) throw new NoteSetNotFoundError()
  if (isSyncLocked(row.externalIngestStatus)) throw new NoteSetLockedError()
  return orgId
}

/**
 * Throw NoteSetLockedError if any of these sets (in this org) is held by the
 * sync. For the other side of a move or merge, whose org the caller checks
 * on its own.
 */
export async function assertNotSyncLocked(orgId: string, noteSetIds: string[]): Promise<void> {
  if (noteSetIds.length === 0) return
  const rows = await db
    .select({ status: noteSets.externalIngestStatus })
    .from(noteSets)
    .where(and(eq(noteSets.orgId, orgId), inArray(noteSets.id, noteSetIds)))
  if (rows.some((r) => isSyncLocked(r.status))) throw new NoteSetLockedError()
}

/** Page variant of requireNoteSetOrgId: calls Next's notFound() on miss. */
export async function requireNoteSetOrgIdOrNotFound(noteSetId: string): Promise<string> {
  try {
    return await requireNoteSetOrgId(noteSetId)
  } catch (err) {
    if (err instanceof NoteSetNotFoundError) notFound()
    throw err
  }
}

/**
 * Resolve a file to its parent note set and assert that note set is in the
 * caller's org. Returns the org id and parent noteSetId. Throws
 * NoteSetNotFoundError when the file is absent or out of org.
 */
export async function requireFileOrg(
  fileId: string,
): Promise<{ orgId: string; noteSetId: string }> {
  const orgId = await getOrgId()
  const row = await db.query.files.findFirst({
    where: eq(files.id, fileId),
    columns: { noteSetId: true },
    with: { noteSet: { columns: { orgId: true } } },
  })
  if (!row || row.noteSet.orgId !== orgId) throw new NoteSetNotFoundError()
  return { orgId, noteSetId: row.noteSetId }
}

/**
 * `requireFileOrg` for an action that changes the page: also throws
 * NoteSetLockedError while the sync holds its set.
 */
export async function requireEditableFile(
  fileId: string,
): Promise<{ orgId: string; noteSetId: string }> {
  const orgId = await getOrgId()
  const row = await db.query.files.findFirst({
    where: eq(files.id, fileId),
    columns: { noteSetId: true },
    with: { noteSet: { columns: { orgId: true, externalIngestStatus: true } } },
  })
  if (!row || row.noteSet.orgId !== orgId) throw new NoteSetNotFoundError()
  if (isSyncLocked(row.noteSet.externalIngestStatus)) throw new NoteSetLockedError()
  return { orgId, noteSetId: row.noteSetId }
}

/**
 * Route-handler wrapper: returns the caller's org id, or a 404 Response to send
 * when the note set isn't in their org. Lets a handler both authorize and thread
 * the org id into the pipeline in two lines:
 *
 *   const orgId = await requireNoteSetOrgIdOrResponse(noteSetId)
 *   if (orgId instanceof Response) return orgId
 */
export async function requireNoteSetOrgIdOrResponse(
  noteSetId: string,
): Promise<string | Response> {
  try {
    return await requireNoteSetOrgId(noteSetId)
  } catch (err) {
    if (err instanceof NoteSetNotFoundError) {
      return Response.json({ error: err.message, code: "NOT_FOUND" }, { status: 404 })
    }
    throw err
  }
}

/**
 * Route-handler wrapper for file-keyed endpoints: returns { orgId, noteSetId },
 * or a 404 Response when the file isn't in the caller's org.
 */
export async function requireFileOrgOrResponse(
  fileId: string,
): Promise<{ orgId: string; noteSetId: string } | Response> {
  try {
    return await requireFileOrg(fileId)
  } catch (err) {
    if (err instanceof NoteSetNotFoundError) {
      return Response.json({ error: err.message, code: "NOT_FOUND" }, { status: 404 })
    }
    throw err
  }
}

/**
 * Route-handler wrapper for endpoints that change the set: the org id, a 404
 * Response when the set isn't in the caller's org, or a 409 while the sync
 * holds it.
 */
export async function requireEditableNoteSetOrResponse(
  noteSetId: string,
): Promise<string | Response> {
  try {
    return await requireEditableNoteSet(noteSetId)
  } catch (err) {
    if (err instanceof NoteSetNotFoundError) {
      return Response.json({ error: err.message, code: "NOT_FOUND" }, { status: 404 })
    }
    if (err instanceof NoteSetLockedError) {
      return Response.json({ error: err.message, code: "SYNC_LOCKED" }, { status: 409 })
    }
    throw err
  }
}
