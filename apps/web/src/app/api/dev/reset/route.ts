import { NextResponse } from "next/server"
import { db } from "@/db/index"
import { files, noteSets, stageRuns } from "@/db/schema"
import { directorGuard } from "@/lib/auth"
import { deleteAllBlobs } from "@/lib/blob"

export async function DELETE() {
  // Wipes every note set and blob — director only, never just any session.
  // Intentionally cross-org: this is the "nuke the dev database" tool, not an
  // org-scoped delete. Org-scoped deletion goes through deleteNoteSet().
  const forbidden = await directorGuard()
  if (forbidden) return forbidden

  await db.delete(stageRuns)
  await db.delete(files)
  await db.delete(noteSets)
  const blobsDeleted = await deleteAllBlobs()

  return NextResponse.json({ ok: true, blobsDeleted })
}
