/**
 * The gateway's quiet timer fired: close the org's batch if nothing arrived
 * since. If a file did arrive, the answer carries the new quiet time and the
 * gateway sets its timer again.
 */
import { rejectUnlessGateway } from "@/lib/sftp-gateway-auth"
import { resolveOrgBySftpUsername } from "@/lib/sftp-account"
import { closeBatchIfQuiet } from "@/lib/ingest-batch"

export async function POST(request: Request) {
  const denied = rejectUnlessGateway(request)
  if (denied) return denied

  const body = (await request.json().catch(() => ({}))) as { username?: unknown }
  if (typeof body.username !== "string") {
    return Response.json({ error: "Missing username" }, { status: 400 })
  }
  const orgId = await resolveOrgBySftpUsername(body.username)
  if (!orgId) return Response.json({ closed: false, quietAt: null })

  const result = await closeBatchIfQuiet(orgId)
  return Response.json(
    result.closed
      ? { closed: true }
      : { closed: false, quietAt: result.quietAt?.toISOString() ?? null },
  )
}
