/**
 * The gateway's minute tick: close quiet batches and re-fire the pokes that
 * can go missing (lib/ingest-batch.ts, `sweepBatches`), and take up work a
 * stopped machine left (lib/ingest-recovery.ts, `sweepUnfinished`), and delete
 * expired original scans (lib/original-scan.ts), and check the worker hours
 * of the last 24 hours against the cost alert (lib/cost-alerts.ts), and count
 * the storage once a day (lib/metrics/storage-usage.ts), and pick up reading
 * music that got stuck (lib/music-pass.ts, `sweepMusicPass`), and pick the
 * pages that stand for each set (lib/music-reference.ts). Behind the gateway's shared secret like the other `/api/ingest/sftp/*` routes.
 * Answers the counts so the gateway can log a sweep that did something, and
 * `busy` so it knows whether to keep ticking every minute or back off.
 */
import { rejectUnlessGateway } from "@/lib/sftp-gateway-auth"
import { sweepBatches } from "@/lib/ingest-batch"
import { hasRecentIngestWork, sweepUnfinished } from "@/lib/ingest-recovery"
import { sweepExpiredOriginals } from "@/lib/original-scan"
import { sweepExports } from "@/lib/download-worker"
import { checkWorkerHours } from "@/lib/cost-alerts"
import { snapshotStorage } from "@/lib/metrics/storage-usage"
import { sweepMusicPass } from "@/lib/music-pass"
import { sweepMusicReferences } from "@/lib/music-reference"
import { logger } from "@/lib/log"

const log = logger("cost")

export async function POST(request: Request) {
  const denied = rejectUnlessGateway(request)
  if (denied) return denied
  const batches = await sweepBatches()
  const unfinished = await sweepUnfinished()
  await sweepExpiredOriginals()
  await sweepExports().catch(() => log.warn("could not sweep expired downloads"))
  // Only in production: a local run may share its database but not its bucket prefix.
  if (process.env.FLY_APP_NAME) await snapshotStorage()
  // A failed check must not stop the sweep; it says so, and runs again next tick.
  await checkWorkerHours().catch((err: unknown) => {
    log.warn("worker hours check failed", { error: err instanceof Error ? err.message : String(err) })
  })
  // Before the pass's own sweep, which starts the machine for what this queues.
  const references = await sweepMusicReferences().catch((err: unknown) => {
    log.warn("music reference sweep failed", { error: err instanceof Error ? err.message : String(err) })
    return { waiting: false }
  })
  // Pages waiting to have their music read keep the tick at a minute, so a
  // machine that stopped too early is started again soon.
  const music = await sweepMusicPass().catch((err: unknown) => {
    log.warn("music pass sweep failed", { error: err instanceof Error ? err.message : String(err) })
    return { waiting: false }
  })
  const busy = (await hasRecentIngestWork()) || music.waiting || references.waiting
  return Response.json({ ...batches, ...unfinished, busy })
}
