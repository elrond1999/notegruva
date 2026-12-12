import { and, asc, eq, isNull } from "drizzle-orm"
import { db } from "@/db"
import { files, noteSets } from "@/db/schema"
import { getOrgId } from "@/lib/auth"
import { getStorage } from "@/lib/storage"
import { readVoiceNames } from "@/lib/voice-names"
import { buildDownload, downloadParts, safeName } from "@/lib/note-set-download"
import type { AssignedInstrument, PageEntry } from "@/app/_components/types"

const headers = { "Cache-Control": "private, no-store" }

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const orgId = await getOrgId()
  const query = new URL(request.url).searchParams
  const format = query.get("format")
  if (format !== "list" && format !== "pdf" && format !== "zip" && format !== "part") {
    return new Response("Ukjent format.", { status: 400, headers })
  }
  const set = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, id), eq(noteSets.orgId, orgId)),
    columns: { title: true, storageMode: true, voiceNames: true },
    with: {
      files: {
        where: and(isNull(files.duplicateOfId), isNull(files.ignoredAt)),
        orderBy: [asc(files.sortOrder), asc(files.createdAt), asc(files.id)],
        columns: {
          id: true, pageCategory: true, assignedInstrument: true, sortOrder: true,
          cleanedBlobUrl: true, status: true, cleanAnalysis: true,
        },
      },
    },
  })
  if (!set) return new Response("Fant ikke notesettet.", { status: 404, headers })
  const ready = set.files.filter(file => file.status === "done" && file.cleanedBlobUrl)
  const parts = downloadParts(ready.map(file => ({
    ...file,
    analysis: file.cleanAnalysis as PageEntry["analysis"],
    assignedInstrument: file.assignedInstrument as AssignedInstrument | null,
  })), readVoiceNames(set.voiceNames))

  if (format === "list") {
    return Response.json({
      omitted: set.files.length - ready.length,
      parts: parts.map(part => ({ id: part.ids[0], name: part.name, count: part.ids.length })),
    }, { headers })
  }

  const selected = format === "part" ? parts.filter(part => part.ids[0] === query.get("part")) : parts
  if (!selected.length) return new Response("Fant ingen ferdige sider.", { status: 404, headers })
  const zip = format === "zip"
  const storage = getStorage(set.storageMode)
  const title = set.title?.trim() || "Notesett"
  const filename = safeName(format === "part" ? selected[0].name + " - " + title : title)
  const ext = zip ? "zip" : "pdf"
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16))
  try {
    const bytes = await buildDownload(selected, zip, fileId => storage.read(fileId, "cleaned"))
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...headers,
        "Content-Type": zip ? "application/zip" : "application/pdf",
        "Content-Disposition": `attachment; filename="Notesett.${ext}"; filename*=UTF-8''${encoded}.${ext}`,
      },
    })
  } catch {
    return new Response("Kunne ikke lage filen. Prøv igjen.", { status: 500, headers })
  }
}
