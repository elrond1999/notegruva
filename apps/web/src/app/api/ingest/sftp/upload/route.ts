/**
 * One file a printer uploaded over SFTP, posted by the gateway when the
 * printer closed it. The file lands in the org's open batch and starts
 * processing at once; the answer tells the gateway when the batch will count
 * as quiet, so it can call `/api/ingest/sftp/close` then. See docs/spec.md,
 * *SFTP ingestion*.
 */
import { rejectUnlessGateway } from "@/lib/sftp-gateway-auth"
import { resolveOrgBySftpUsername } from "@/lib/sftp-account"
import { getOrgPlan } from "@/lib/auth"
import { receiveBatchFile } from "@/lib/ingest-batch"
import { logger } from "@/lib/log"

const log = logger("sftp")

export async function POST(request: Request) {
  const denied = rejectUnlessGateway(request)
  if (denied) return denied

  const formData = await request.formData()
  const username = formData.get("username")
  const file = formData.get("file")
  if (typeof username !== "string" || !(file instanceof File)) {
    return Response.json({ error: "Missing username or file" }, { status: 400 })
  }
  // The gateway already checked the password at login; the username alone
  // decides which org, and a rotated-away account simply no longer resolves.
  const orgId = await resolveOrgBySftpUsername(username)
  if (!orgId) {
    return Response.json({ accepted: false, reason: "Ukjent SFTP-bruker" })
  }
  // A demo org has no SFTP channel (lib/org-plan.ts).
  if ((await getOrgPlan(orgId)) === "demo") {
    return Response.json({ accepted: false, reason: "Demo uten SFTP" })
  }

  try {
    const result = await receiveBatchFile(orgId, {
      name: file.name,
      mimeType: file.type,
      buffer: Buffer.from(await file.arrayBuffer()),
    })
    if (!result.accepted) return Response.json(result)
    return Response.json({
      accepted: true,
      batchId: result.batchId,
      quietAt: result.quietAt.toISOString(),
    })
  } catch (error) {
    log.error("sftp intake failed", error, { orgId })
    return Response.json({ accepted: false, reason: "Notegruva klarte ikke å ta imot filen." })
  }
}
