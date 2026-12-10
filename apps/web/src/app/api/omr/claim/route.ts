/**
 * The OMR service asks for a page to read (docs/spec, *OMR service (Fly
 * app)*). Answers the oldest page that waits, with the path to download its
 * cleaned image from, or `job: null` when nothing waits. Behind the
 * service's shared secret; 404 when this deployment has none.
 */
import { rejectUnlessOmr } from "@/lib/omr-auth"
import { claimOmrJob } from "@/lib/omr-jobs"
import { finishMusicPassIfRead } from "@/lib/music-pass"
import { logger } from "@/lib/log"

const log = logger("ingest")

export async function POST(request: Request) {
  const denied = rejectUnlessOmr(request)
  if (denied) return denied
  const claim = await claimOmrJob()
  // A page given up may have been the last one its batch waited for.
  for (const batchId of new Set(claim.gaveUp)) {
    await finishMusicPassIfRead(batchId).catch((err: unknown) => {
      log.warn("music pass failed after a page was given up", { batchId, error: err instanceof Error ? err.message : String(err) })
    })
  }
  if (claim.fileId === null) return Response.json({ job: null })
  return Response.json({
    job: { fileId: claim.fileId, image: `/api/omr/page?file=${encodeURIComponent(claim.fileId)}` },
  })
}
