import { resolveSingleTitle } from "./set-labels"
import { createHash } from "node:crypto"
import { and, asc, eq, isNull } from "drizzle-orm"
import { db } from "@/db"
import { files, noteSets } from "@/db/schema"
import { readVoiceNames } from "./voice-names"
import { downloadParts } from "./note-set-download"
import type { AssignedInstrument, PageEntry } from "@/app/_components/types"

export async function selection(id: string, orgId: string, part: string | null = null) {
  const set = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, id), eq(noteSets.orgId, orgId)),
    columns: { title: true, titleManual: true, typedFields: true, storageMode: true, voiceNames: true },
    with: {
      files: {
        where: and(isNull(files.duplicateOfId), isNull(files.ignoredAt)),
        orderBy: [asc(files.sortOrder), asc(files.createdAt), asc(files.id)],
        columns: {
          id: true, pageCategory: true, assignedInstrument: true, sortOrder: true,
          cleanedBlobUrl: true, updatedAt: true, imageEditedAt: true, status: true, cleanAnalysis: true,
        },
      },
    },
  })
  if (!set) return null
  const ready = set.files.filter(file => file.status === "done" && file.cleanedBlobUrl)
  const parts = downloadParts(ready.map(file => ({
    ...file,
    analysis: file.cleanAnalysis as PageEntry["analysis"],
    assignedInstrument: file.assignedInstrument as AssignedInstrument | null,
  })), readVoiceNames(set.voiceNames))

  const selected = part === null ? parts : parts.filter(p => p.ids[0] === part)
  const ids = new Set(selected.flatMap(p => p.ids))
  const versions = ready.filter(f => ids.has(f.id)).map(f => [f.id, f.cleanedBlobUrl, f.updatedAt, f.imageEditedAt])
  const title = await resolveSingleTitle(orgId, id, set)
  const revision = createHash("sha256")
    .update(JSON.stringify([title, set.storageMode, selected, versions])).digest("hex")
  return { parts: selected, revision, mode: set.storageMode, title: title?.trim() || "Notesett",
    omitted: set.files.length - ready.length }
}
