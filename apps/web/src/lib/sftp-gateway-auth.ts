/**
 * The shared secret the SFTP gateway (`apps/sftp-gateway`) presents to the
 * `/api/ingest/sftp/*` routes. They are machine-to-machine and carry no user
 * session, so this bearer token is what proves the caller is our gateway.
 * Unset → fail closed: an unconfigured deployment accepts nothing.
 */
import { timingSafeEqual } from "node:crypto"
import { logger } from "@/lib/log"

const log = logger("sftp")

/** Whether two secrets are the same, in time that does not depend on where they differ. */
export function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** A response to return when the caller is not our gateway, else null. */
export function rejectUnlessGateway(request: Request): Response | null {
  const expected = process.env.SFTP_INGEST_TOKEN?.trim()
  if (!expected) {
    log.error("SFTP_INGEST_TOKEN is not set, refusing SFTP gateway calls")
    return Response.json({ error: "SFTP ingestion is not configured" }, { status: 503 })
  }
  const presented = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? ""
  if (!sameSecret(presented, expected)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }
  return null
}
