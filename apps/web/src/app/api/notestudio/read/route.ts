import { and, eq, isNotNull } from "drizzle-orm"
import { aiAllowed, createOpenAiVlmProvider } from "@notegruva/vlm"
import { db } from "@/db"
import { files, noteSets } from "@/db/schema"
import { directorGuard, getOrgId } from "@/lib/auth"
import { withOrgFeature } from "@/lib/org-features"
import { getStorage } from "@/lib/storage"
import { prompt, transcript } from "./transcript"

const busy = new Set<string>()
const fail = (status: number) => new Response(null, { status })

export async function POST(request: Request) {
  if (process.env.NOTESTUDIO_ENABLED !== "true") return fail(404)
  if (
    !process.env.APP_URL ||
    request.headers.get("origin") !== new URL(process.env.APP_URL).origin ||
    request.headers.get("X-Notegruva-Reader") !== "paid" ||
    request.headers.get("content-type") !== "application/json"
  )
    return fail(403)
  const denied = await directorGuard()
  if (denied) return denied
  const body = await request.json().catch(() => null)
  if (body?.confirmed !== true || typeof body.id !== "string" || !body.id || body.id.length > 128) return fail(400)
  const orgId = await getOrgId()
  return withOrgFeature(orgId, "ai", async () => {
    if (!aiAllowed()) return fail(403)
    if (!process.env.OPENAI_API_KEY?.trim()) return fail(503)
    if (busy.has(orgId)) return fail(429)
    busy.add(orgId)
    try {
      const [row] = await db
        .select({ id: files.id, mode: noteSets.storageMode })
        .from(files)
        .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
        .where(
          and(
            eq(files.id, body.id),
            eq(noteSets.orgId, orgId),
            eq(files.status, "done"),
            isNotNull(files.cleanedBlobUrl),
          ),
        )
      if (!row) return fail(404)
      const image = await getStorage(row.mode).read(row.id, "cleaned")
      if (request.signal.aborted) return fail(408)
      const result = await createOpenAiVlmProvider("studio").transcribe({ image, prompt, maxTokens: 10500 })
      if (!result.text) return fail(422)
      return new Response(transcript(result.text), {
        headers: {
          "Content-Type": "application/vnd.recordare.musicxml+xml",
          "Cache-Control": "private, no-store",
        },
      })
    } catch {
      return fail(502)
    } finally {
      busy.delete(orgId)
    }
  })
}
