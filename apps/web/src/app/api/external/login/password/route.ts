/**
 * POST /api/external/login/password — sign in to Styreportalen with the
 * email + password the director typed into Notegruva's login form.
 *
 * A headless Chromium fills the portal's own form, and on success the
 * captured `storageState` (with IndexedDB, where Firebase keeps the login) is
 * saved for the director's org. With `remember` the email and password are
 * saved in WorkOS Vault (lib/external/saved-login.ts), so the server can sign
 * in again when the session expires; without it any saved login is deleted.
 * The password is never logged (lib/log.ts strips login bodies from Sentry).
 *
 * This is the only login: the portal's other ways in (mobile, Tutti) are not
 * supported, since they need a person at a browser the server runs.
 */
import { memberGuard, getOrgId } from "@/lib/auth"
import { launchChromium } from "@/lib/external/launcher"
import { saveSession } from "@/lib/external/session-store"
import { forgetLogin, saveLogin } from "@/lib/external/saved-login"
import { tryAcquire } from "@/lib/external/mutex"
import { fakeLogin, fakePortalEnabled } from "@/lib/external/fake-portal"
import { captureStorageState, signInWithPassword } from "@/lib/external/styreportalen/pages/login"
import { logger } from "@/lib/log"
import type { Browser } from "playwright"

const PORTAL = "styreportalen"

const log = logger("external-login")

export async function POST(request: Request): Promise<Response> {
  const forbidden = await memberGuard()
  if (forbidden) return forbidden

  const orgId = await getOrgId()
  const body = (await request.json().catch(() => null)) as
    | { email?: unknown; password?: unknown; remember?: unknown }
    | null
  const email = typeof body?.email === "string" ? body.email.trim() : ""
  const password = typeof body?.password === "string" ? body.password : ""
  const remember = body?.remember === true
  if (!email || !password) {
    return Response.json({ error: "Skriv inn e-post og passord", code: "MISSING" }, { status: 400 })
  }

  // Local runs only (`STYREPORTALEN_FAKE=1`): any login works, nothing is saved in Vault.
  if (fakePortalEnabled()) {
    await fakeLogin(orgId)
    return Response.json({ capturedAt: new Date().toISOString(), remembered: false })
  }

  const mutex = await tryAcquire("browser")
  if (!mutex) {
    return Response.json(
      { error: "En annen nettleseroppgave kjører allerede. Prøv igjen om litt.", code: "BUSY" },
      { status: 409 },
    )
  }

  let browser: Browser | null = null
  try {
    browser = await launchChromium({ headless: true })
    const context = await browser.newContext()
    const page = await context.newPage()
    const outcome = await signInWithPassword(page, email, password)
    if (outcome.kind === "rejected") {
      return Response.json(
        {
          error: outcome.message ?? "Styreportalen godtok ikke e-post og passord.",
          code: "REJECTED",
        },
        { status: 401 },
      )
    }
    await saveSession(orgId, PORTAL, await captureStorageState(context))
    // The login worked either way: a Vault failure only means no automatic
    // sign-in later, so it is logged rather than shown as a failed login.
    let remembered = false
    try {
      if (remember) {
        await saveLogin(orgId, PORTAL, { email, password })
        remembered = true
      } else {
        await forgetLogin(orgId, PORTAL)
      }
    } catch (err) {
      log.error(remember ? "could not save the portal login" : "could not forget the portal login", err)
    }
    return Response.json({ capturedAt: new Date().toISOString(), remembered })
  } catch (err) {
    log.error("password login failed", err)
    const message = err instanceof Error ? err.message : "Ukjent feil"
    return Response.json({ error: `Innloggingen feilet: ${message}`, code: "FAILED" }, { status: 500 })
  } finally {
    await browser?.close().catch(() => {})
    mutex.release()
  }
}
