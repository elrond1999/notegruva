/**
 * POST /api/external/login/run — the Styreportalen password login, run on the
 * sync machine. Machine to machine: `web` checks the director's session, takes
 * the org from it and passes the login on here over flycast
 * (lib/external/portal-login.ts), since Chromium does not run on `web`.
 *
 * No user session (exempt from the WorkOS gate in proxy.ts), and the body
 * names the org, so on Fly it answers only on the sync machine, which has no
 * public address (its service is flycast only, fly.toml): the public service
 * routes to `web`, where this answers 404. The shared `INGEST_CLAIM_TOKEN` is
 * checked too when it is set. The body holds a password: nothing here logs it.
 */
import { readPortalLogin, runPortalLogin } from "@/lib/external/portal-login"

export async function POST(request: Request): Promise<Response> {
  const group = process.env.FLY_PROCESS_GROUP
  const token = process.env.INGEST_CLAIM_TOKEN?.trim()
  if (group && group !== "sync") {
    return Response.json({ error: "Not found" }, { status: 404 })
  }
  if (token && request.headers.get("x-ingest-claim-token") !== token) {
    return Response.json({ error: "Forbidden" }, { status: 403 })
  }
  const body = (await request.json().catch(() => null)) as { orgId?: unknown } | null
  const orgId = typeof body?.orgId === "string" ? body.orgId : ""
  const login = readPortalLogin(body, orgId)
  if (!login) {
    return Response.json({ error: "Skriv inn e-post og passord", code: "MISSING" }, { status: 400 })
  }
  const answer = await runPortalLogin(login)
  return Response.json(answer.body, { status: answer.status })
}
