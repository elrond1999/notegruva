import { randomUUID } from "node:crypto"
import { and, eq, gt } from "drizzle-orm"
import { after } from "next/server"
import { db } from "@/db"
import { noteExports } from "@/db/schema"
import { getOrgId } from "@/lib/auth"
import { getDefaultStorageMode, getStorage } from "@/lib/storage"
import { selection } from "@/lib/download-selection"
import { exportLifetime, runExport, runSmallExport, smallExportPageLimit } from "@/lib/download-worker"
import { safeName } from "@/lib/note-set-download"
import { wakeExportWorker } from "@/lib/export-wakeup"

const headers = { "Cache-Control": "private, no-store" }
type Context = { params: Promise<{ id: string }> }
const missing = () => new Response("Fant ingen ferdige sider.", { status: 404, headers })

function startWorker(job: string) {
  if (!wakeExportWorker() && !process.env.FLY_APP_NAME) {
    // Same single-process fallback as local ingestion.
    void runExport(job).catch(() => console.warn("Could not start local download"))
  }
}

export async function POST(request: Request, { params }: Context) {
  if (request.headers.get("X-Notegruva-Download") !== "1") return new Response(null, { status: 403 })
  const { id } = await params
  const orgId = await getOrgId()
  const query = new URL(request.url).searchParams
  const format = query.get("format")
  if (format !== "pdf" && format !== "zip" && format !== "part") {
    return new Response("Ukjent format.", { status: 400, headers })
  }
  const part = format === "part" ? query.get("part") : null
  if (format === "part" && !part) return missing()
  const plan = await selection(id, orgId, part)
  if (!plan?.parts.length) return missing()
  // Reuse an in-flight request, including after a reload on a phone.
  const active = await db.query.noteExports.findFirst({
    columns: { id: true },
    where: and(eq(noteExports.orgId, orgId), eq(noteExports.noteSetId, id),
      eq(noteExports.revision, plan.revision), eq(noteExports.format, format),
      eq(noteExports.status, "pending"), gt(noteExports.expiresAt, new Date())),
  })
  if (active) return Response.json({ job: active.id }, { status: 202, headers })
  const job = randomUUID()
  await db.insert(noteExports).values({
    id: job, noteSetId: id, orgId, format, part, revision: plan.revision,
    expiresAt: new Date(Date.now() + exportLifetime),
  })
  if (format !== "zip" && plan.parts.reduce((count, part) => count + part.ids.length, 0) <= smallExportPageLimit) {
    after(async () => {
      if (!(await runSmallExport(job).catch(() => false))) startWorker(job)
    })
  } else {
    startWorker(job)
  }
  return Response.json({ job }, { status: 202, headers })
}

export async function GET(request: Request, { params }: Context) {
  const { id } = await params
  const orgId = await getOrgId()
  const query = new URL(request.url).searchParams
  if (query.get("format") === "list") {
    const plan = await selection(id, orgId)
    if (!plan) return missing()
    return Response.json({
      omitted: plan.omitted,
      parts: plan.parts.map(part => ({ id: part.ids[0], name: part.name, count: part.ids.length })),
    }, { headers })
  }
  const job = await db.query.noteExports.findFirst({
    where: and(eq(noteExports.id, query.get("job") ?? ""), eq(noteExports.orgId, orgId),
      eq(noteExports.noteSetId, id), gt(noteExports.expiresAt, new Date())),
  })
  if (!job) return missing()
  if (job.status === "failed" || job.status === "changed") {
    return Response.json({ status: job.status }, { status: 409, headers })
  }
  if (job.status !== "ready" || !job.blobId) return Response.json({ status: job.status }, { status: 202, headers })
  const plan = await selection(id, orgId, job.part)
  if (!plan || plan.revision !== job.revision) return Response.json({ status: "changed" }, { status: 409, headers })
  if (!query.has("file")) return Response.json({ status: "ready", lifetime: job.expiresAt.getTime() - Date.now() }, { headers })

  const zip = job.format === "zip"
  const filename = safeName(job.part ? plan.parts[0].name + " - " + plan.title : plan.title)
  const ext = zip ? "zip" : "pdf"
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16))
  const storage = getStorage(getDefaultStorageMode())
  const file = await storage.serveBytes(storage.getUrl(job.blobId, "download"))
  if (!file.ok) return missing()
  return new Response(file.body, {
    headers: {
      ...headers,
      "Content-Type": zip ? "application/zip" : "application/pdf",
      "Content-Disposition": `attachment; filename="Notesett.${ext}"; filename*=UTF-8''${encoded}.${ext}`,
    },
  })
}
