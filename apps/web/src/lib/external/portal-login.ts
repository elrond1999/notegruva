/**
 * The Styreportalen password login (docs/spec/external-sync.md, *Routes &
 * sessions* → `POST /api/external/login/password`).
 *
 * The director's request reaches `web`, which checks their session and takes
 * the org from it. Chromium does not run on `web` (lib/external/launcher.ts),
 * so on Fly `web` passes the login on to the sync machine
 * (`POST /api/external/login/run`, authed by `INGEST_CLAIM_TOKEN`) and
 * returns its answer as it is. Off Fly, or with no `SYNC_URL`, the login runs
 * in the process that took the request.
 *
 * The password is never logged or stored here: on success it goes to WorkOS
 * Vault only when `remember` is set (lib/external/saved-login.ts), and
 * lib/log.ts strips `/api/external/login*` bodies from Sentry events.
 */
import type { Browser } from "playwright"
import { logger } from "@/lib/log"
import { fakeLogin, fakePortalEnabled } from "./fake-portal"
import { launchChromium } from "./launcher"
import { acquire, CHECK_BROWSER } from "./mutex"
import { forgetLogin, saveLogin } from "./saved-login"
import { saveSession } from "./session-store"
import { captureStorageState, signInWithPassword } from "./styreportalen/pages/login"

const PORTAL = "styreportalen"

const log = logger("external-login")

/** A login to run, with the org from the director's session. */
export interface PortalLogin {
  orgId: string
  email: string
  password: string
  remember: boolean
}

/** The route `web` passes a login on to, on the sync machine. */
export const LOGIN_RUN_PATH = "/api/external/login/run"

/** What the login answers: an HTTP status and a JSON body for the page. */
export interface LoginAnswer {
  status: number
  body: Record<string, unknown>
}

/** Read a login's fields from a request body, or null when one is missing. */
export function readPortalLogin(body: unknown, orgId: string): PortalLogin | null {
  const v = (body ?? {}) as { email?: unknown; password?: unknown; remember?: unknown }
  const email = typeof v.email === "string" ? v.email.trim() : ""
  const password = typeof v.password === "string" ? v.password : ""
  if (!email || !password || !orgId) return null
  return { orgId, email, password, remember: v.remember === true }
}

/** The sync machine's flycast address when this process must pass logins on, else null. */
function loginForwardUrl(): string | null {
  const group = process.env.FLY_PROCESS_GROUP
  if (!group || group === "sync") return null
  const url = process.env.SYNC_URL?.trim()
  return url ? url.replace(/\/+$/, "") : null
}

/** Sign in on the sync machine, or here when this process may run Chromium. */
export async function portalLogin(login: PortalLogin): Promise<LoginAnswer> {
  const url = loginForwardUrl()
  if (!url) return runPortalLogin(login)
  try {
    const headers: Record<string, string> = { "content-type": "application/json" }
    const token = process.env.INGEST_CLAIM_TOKEN?.trim()
    if (token) headers["x-ingest-claim-token"] = token
    const res = await fetch(`${url}${LOGIN_RUN_PATH}`, {
      method: "POST",
      headers,
      body: JSON.stringify(login),
    })
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (body) return { status: res.status, body }
    return { status: 502, body: { error: `Innloggingen feilet: svar ${res.status} fra synkmaskinen`, code: "FAILED" } }
  } catch (err) {
    // Never the login itself: the error of a failed fetch holds no body.
    log.error("could not reach the sync machine for a portal login", err)
    return { status: 502, body: { error: "Innloggingen feilet: fikk ikke kontakt med synkmaskinen", code: "FAILED" } }
  }
}

/** Fill the portal's login form in a headless Chromium and save the session. */
export async function runPortalLogin(login: PortalLogin): Promise<LoginAnswer> {
  const { orgId, email, password, remember } = login

  // Local runs only (`STYREPORTALEN_FAKE=1`): any login works, nothing is saved in Vault.
  if (fakePortalEnabled()) {
    await fakeLogin(orgId)
    return { status: 200, body: { capturedAt: new Date().toISOString(), remembered: false } }
  }

  // The slot a check uses too, never an upload's: a login does not wait for an
  // upload that can take an hour, only for a check (seconds).
  const mutex = await acquire(CHECK_BROWSER)
  let browser: Browser | null = null
  try {
    browser = await launchChromium({ headless: true })
    const context = await browser.newContext()
    const page = await context.newPage()
    const outcome = await signInWithPassword(page, email, password)
    if (outcome.kind === "rejected") {
      return {
        status: 401,
        body: { error: outcome.message ?? "Styreportalen godtok ikke e-post og passord.", code: "REJECTED" },
      }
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
    return { status: 200, body: { capturedAt: new Date().toISOString(), remembered } }
  } catch (err) {
    log.error("password login failed", err)
    const message = err instanceof Error ? err.message : "Ukjent feil"
    return { status: 500, body: { error: `Innloggingen feilet: ${message}`, code: "FAILED" } }
  } finally {
    await browser?.close().catch(() => {})
    mutex.release()
  }
}
