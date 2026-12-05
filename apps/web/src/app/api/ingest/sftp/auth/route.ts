/**
 * SFTP login check. The gateway forwards each SSH password login here, so the
 * password hash never leaves the database. Answers 200 with `ok` either way:
 * a wrong password is an answer, not a transport failure.
 */
import { rejectUnlessGateway } from "@/lib/sftp-gateway-auth"
import { verifySftpLogin } from "@/lib/sftp-account"
import { getOrgPlan } from "@/lib/auth"

export async function POST(request: Request) {
  const denied = rejectUnlessGateway(request)
  if (denied) return denied

  const body = (await request.json().catch(() => ({}))) as { username?: unknown; password?: unknown }
  if (typeof body.username !== "string" || typeof body.password !== "string") {
    return Response.json({ error: "Missing username or password" }, { status: 400 })
  }
  const orgId = await verifySftpLogin(body.username, body.password)
  // A demo org has no SFTP channel (lib/org-plan.ts).
  return Response.json({ ok: orgId !== null && (await getOrgPlan(orgId)) !== "demo" })
}
