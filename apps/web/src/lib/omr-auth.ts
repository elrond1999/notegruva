/**
 * The shared secret the OMR service (`apps/omr`) presents to `/api/omr/*`.
 * The routes are machine-to-machine and carry no user session, so this
 * bearer token is what proves the caller is our service.
 *
 * Unset means music reading is not set up in this deployment: the routes
 * answer 404, as if they were not there, and the music pass queues nothing
 * (`omrConfigured`).
 */
import { sameSecret } from "@/lib/sftp-gateway-auth"

function secret(): string | null {
  return process.env.OMR_SECRET?.trim() || null
}

/** Whether this deployment has an OMR service to talk to. */
export function omrConfigured(): boolean {
  return secret() !== null
}

/** A response to return when the caller is not our OMR service, else null. */
export function rejectUnlessOmr(request: Request): Response | null {
  const expected = secret()
  if (expected === null) return new Response("Not found", { status: 404 })
  const presented = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? ""
  if (!sameSecret(presented, expected)) return Response.json({ error: "Unauthorized" }, { status: 401 })
  return null
}
