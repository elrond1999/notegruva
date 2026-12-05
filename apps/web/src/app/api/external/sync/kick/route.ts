/**
 * POST /api/external/sync/kick — start the Styreportalen sync queue
 * (lib/external/sync-queue.ts). Machine to machine: the web machine forwards
 * its kicks here over flycast (`SYNC_URL`), and reaching the `sync` service is
 * what makes Fly start the sync machine. Answers at once; the queue runs in
 * the background and the machine stops itself when it is empty.
 *
 * No user session (exempt from the WorkOS gate in proxy.ts), so it is authed
 * by the shared `INGEST_CLAIM_TOKEN` like `/api/ingest/claim`, since the route
 * is also reachable on the public web service. Unset token: the check is
 * skipped (local dev).
 */
import { kickSyncQueue } from "@/lib/external/sync-queue"

export async function POST(request: Request): Promise<Response> {
  const requiredToken = process.env.INGEST_CLAIM_TOKEN?.trim()
  if (requiredToken && request.headers.get("x-ingest-claim-token") !== requiredToken) {
    return Response.json({ error: "Forbidden" }, { status: 403 })
  }
  kickSyncQueue({ force: true })
  return Response.json({ status: "kicked" }, { status: 202 })
}
