/**
 * The cleaned image of a page the OMR service has claimed. Only a claimed
 * page is served, and only to the service (its shared secret): the image is
 * licensed sheet music, and this is its one way out of storage to our own
 * reading machine.
 */
import { storageOfFile } from "@/lib/bar-facts-store"
import { rejectUnlessOmr } from "@/lib/omr-auth"
import { isClaimed } from "@/lib/omr-jobs"

const notFound = () => new Response("Not found", { status: 404 })

export async function GET(request: Request) {
  const denied = rejectUnlessOmr(request)
  if (denied) return denied
  const fileId = new URL(request.url).searchParams.get("file")
  if (!fileId || !(await isClaimed(fileId))) return notFound()
  const storage = await storageOfFile(fileId)
  if (storage === null) return notFound()
  try {
    const image = await storage.read(fileId, "cleaned")
    return new Response(new Uint8Array(image), {
      headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
    })
  } catch {
    return notFound()
  }
}
