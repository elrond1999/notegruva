import sharp from "sharp"
import { eq } from "drizzle-orm"
import { db } from "@/db/index"
import { files } from "@/db/schema"
import { requireFileOrgOrResponse, requireNoteSetOrgIdOrResponse } from "@/lib/note-set-access"
import { orgHasFeature } from "@/lib/org-features"
import { detectModeFromUrl, getStorage } from "@/lib/storage"
import { loadGatherLines } from "@/lib/text-gather"

/**
 * The lines of the page on screen, each with how many pages have it
 * (lib/text-gather.ts). `set` is the note set on screen, absent in the staging
 * area. A route and not a server action: those run one at a time, so a page
 * turn would hold up a verdict, and this read is dropped when the page turns.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const access = await requireFileOrgOrResponse(id)
  if (access instanceof Response) return access
  const onSet = new URL(request.url).searchParams.get("set")
  if (onSet !== null) {
    const set = await requireNoteSetOrgIdOrResponse(onSet)
    if (set instanceof Response) return set
  }
  if (!(await orgHasFeature(access.orgId, "gather"))) return Response.json([])
  const lines = await loadGatherLines(access.orgId, onSet, id, () => cleanedImageSize(id))
  return Response.json(lines, { headers: { "Cache-Control": "no-store" } })
}

async function cleanedImageSize(fileId: string): Promise<{ width: number; height: number } | null> {
  const page = await db.query.files.findFirst({ where: eq(files.id, fileId), columns: { cleanedBlobUrl: true } })
  if (!page?.cleanedBlobUrl) return null
  try {
    const image = await getStorage(detectModeFromUrl(page.cleanedBlobUrl)).read(fileId, "cleaned")
    const { width, height } = await sharp(image).metadata()
    return width && height ? { width, height } : null
  } catch {
    return null
  }
}
