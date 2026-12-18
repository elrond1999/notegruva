/**
 * POST /api/external/login/password — sign in to Styreportalen with the
 * email + password the director typed into Notegruva's login form.
 *
 * This route checks the director's session and takes the org from it. The
 * login itself (a headless Chromium filling the portal's own form, then the
 * session saved for the org, and with `remember` the email and password in
 * WorkOS Vault) runs on the sync machine, never on `web`
 * (lib/external/portal-login.ts). The password is never logged (lib/log.ts
 * strips login bodies from Sentry).
 *
 * This is the only login: the portal's other ways in (mobile, Tutti) are not
 * supported, since they need a person at a browser the server runs.
 */
import { memberGuard, getOrgId } from "@/lib/auth"
import { portalLogin, readPortalLogin } from "@/lib/external/portal-login"

export async function POST(request: Request): Promise<Response> {
  const forbidden = await memberGuard()
  if (forbidden) return forbidden

  const orgId = await getOrgId()
  const login = readPortalLogin(await request.json().catch(() => null), orgId)
  if (!login) {
    return Response.json({ error: "Skriv inn e-post og passord", code: "MISSING" }, { status: 400 })
  }
  const answer = await portalLogin(login)
  return Response.json(answer.body, { status: answer.status })
}
