import { NextResponse } from "next/server"
import { db } from "@/db/index"
import { files, noteSets, stageRuns } from "@/db/schema"
import { eq, desc, sql, and, isNull } from "drizzle-orm"
import { rerunNoteSetPipeline } from "@/lib/reprocess"
import { abortPipelineRun, getActiveRuns } from "@/lib/pipeline-log"
import { directorGuard, getOrgId } from "@/lib/auth"
import { requireNoteSetOrgIdOrResponse } from "@/lib/note-set-access"

export async function GET(request: Request) {
  const forbidden = await directorGuard()
  if (forbidden) return forbidden

  const { searchParams } = new URL(request.url)
  const noteSetId = searchParams.get("id")

  if (noteSetId) {
    const orgId = await requireNoteSetOrgIdOrResponse(noteSetId)
    if (orgId instanceof Response) return orgId
    return NextResponse.json(await diagnoseNoteSet(noteSetId, orgId))
  }

  // Lightweight: single query for this org's active pipelines
  const active = await getActiveRuns(await getOrgId())
  return NextResponse.json({ noteSets: active, timestamp: new Date().toISOString() })
}

/** POST /api/dev/pipeline?id=<noteSetId> — reset and re-run the note-set pipeline */
export async function POST(request: Request) {
  const forbidden = await directorGuard()
  if (forbidden) return forbidden

  const { searchParams } = new URL(request.url)
  const noteSetId = searchParams.get("id")

  if (!noteSetId) {
    return NextResponse.json({ error: "Missing ?id= parameter" }, { status: 400 })
  }

  const orgId = await requireNoteSetOrgIdOrResponse(noteSetId)
  if (orgId instanceof Response) return orgId

  await rerunNoteSetPipeline(noteSetId, orgId)
  return NextResponse.json({ ok: true, noteSetId, message: "Pipeline reset and re-triggered" })
}

/** DELETE /api/dev/pipeline?id=<noteSetId> — abort a running pipeline */
export async function DELETE(request: Request) {
  const forbidden = await directorGuard()
  if (forbidden) return forbidden

  const { searchParams } = new URL(request.url)
  const noteSetId = searchParams.get("id")

  if (!noteSetId) {
    // Abort all of this org's active runs
    const orgId = await getOrgId()
    const active = await getActiveRuns(orgId)
    for (const run of active) {
      await abortPipelineRun(run.id, orgId)
    }
    return NextResponse.json({ ok: true, aborted: active.map((r) => r.id) })
  }

  const orgId = await requireNoteSetOrgIdOrResponse(noteSetId)
  if (orgId instanceof Response) return orgId

  const aborted = await abortPipelineRun(noteSetId, orgId)
  return NextResponse.json({ ok: true, noteSetId, aborted })
}

async function diagnoseNoteSet(noteSetId: string, orgId: string) {
  const noteSet = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
  })

  if (!noteSet) return { error: "Note set not found" }

  const allFiles = await db
    .select({
      id: files.id,
      originalName: files.originalName,
      status: files.status,
      errorMessage: files.errorMessage,
      duplicateOfId: files.duplicateOfId,
      sortOrder: files.sortOrder,
    })
    .from(files)
    .where(eq(files.noteSetId, noteSetId))

  const allStageRuns = await db
    .select({
      id: stageRuns.id,
      stage: stageRuns.stage,
      fileId: stageRuns.fileId,
      status: stageRuns.status,
      error: stageRuns.error,
      createdAt: stageRuns.createdAt,
      updatedAt: stageRuns.updatedAt,
    })
    .from(stageRuns)
    .where(eq(stageRuns.noteSetId, noteSetId))

  const now = Date.now()

  const fileStages = allFiles.map((f) => {
    const stages = allStageRuns
      .filter((sr) => sr.fileId === f.id)
      .map((sr) => ({
        stage: sr.stage,
        status: sr.status,
        error: sr.error,
        elapsedMs:
          sr.status === "processing"
            ? now - new Date(sr.updatedAt).getTime()
            : null,
        createdAt: sr.createdAt,
        updatedAt: sr.updatedAt,
      }))

    return { ...f, stages }
  })

  const noteSetStages = allStageRuns
    .filter((sr) => !sr.fileId)
    .map((sr) => ({
      stage: sr.stage,
      status: sr.status,
      error: sr.error,
      elapsedMs:
        sr.status === "processing"
          ? now - new Date(sr.updatedAt).getTime()
          : null,
      durationMs:
        sr.status === "done"
          ? new Date(sr.updatedAt).getTime() - new Date(sr.createdAt).getTime()
          : null,
      createdAt: sr.createdAt,
      updatedAt: sr.updatedAt,
    }))

  return {
    noteSet: {
      id: noteSet.id,
      title: noteSet.title,
      pipelineStatus: noteSet.pipelineStatus,
      createdAt: noteSet.createdAt,
      updatedAt: noteSet.updatedAt,
    },
    noteSetStages,
    files: fileStages,
    timestamp: new Date().toISOString(),
  }
}
