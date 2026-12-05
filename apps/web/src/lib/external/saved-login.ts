/**
 * A portal login the director chose to save ("Husk passordet"), so the server
 * can sign in again by itself when the stored session expires.
 *
 * The email and password live in WorkOS Vault: one object per (org, portal),
 * named `<portal>-login-<orgId>` and encrypted with the org's own key (key
 * context `organization_id`). Our DB only marks that one exists
 * (`external_sessions.login_email`, `login_saved_at`), so a page can show it
 * without reading the secret. The WorkOS API key can read every org's objects:
 * callers pass the org of the signed-in director or of the note set, never one
 * from a request body.
 */
import { getWorkOS } from "@workos-inc/authkit-nextjs"
import { and, eq } from "drizzle-orm"
import { db } from "@/db/index"
import { externalSessions } from "@/db/schema"

export interface PortalLogin {
  email: string
  password: string
}

export interface SavedLoginInfo {
  email: string
  savedAt: Date
}

function objectName(orgId: string, portal: string): string {
  return `${portal}-login-${orgId}`
}

/** WorkOS answers 404 for an object that does not exist. */
function isNotFound(err: unknown): boolean {
  return err instanceof Error && "status" in err && err.status === 404
}

/**
 * Save (or replace) the org's login. Call after the session row is saved:
 * the marker goes on that row.
 */
export async function saveLogin(orgId: string, portal: string, login: PortalLogin): Promise<void> {
  const vault = getWorkOS().vault
  const name = objectName(orgId, portal)
  const value = JSON.stringify({ email: login.email, password: login.password })
  try {
    const existing = await vault.readObjectByName(name)
    await vault.updateObject({ id: existing.id, value })
  } catch (err) {
    if (!isNotFound(err)) throw err
    await vault.createObject({ name, value, context: { organization_id: orgId } })
  }
  await db
    .update(externalSessions)
    .set({ loginEmail: login.email, loginSavedAt: new Date() })
    .where(and(eq(externalSessions.orgId, orgId), eq(externalSessions.portal, portal)))
}

/** The saved login, or null when none is saved (no Vault call then). */
export async function loadLogin(orgId: string, portal: string): Promise<PortalLogin | null> {
  if (!(await savedLoginInfo(orgId, portal))) return null
  try {
    const object = await getWorkOS().vault.readObjectByName(objectName(orgId, portal))
    return parseLogin(object.value)
  } catch (err) {
    if (isNotFound(err)) return null
    throw err
  }
}

/** Delete the saved login. Safe to call when none is saved. */
export async function forgetLogin(orgId: string, portal: string): Promise<void> {
  const vault = getWorkOS().vault
  try {
    const existing = await vault.readObjectByName(objectName(orgId, portal))
    await vault.deleteObject({ id: existing.id })
  } catch (err) {
    if (!isNotFound(err)) throw err
  }
  await db
    .update(externalSessions)
    .set({ loginEmail: null, loginSavedAt: null })
    .where(and(eq(externalSessions.orgId, orgId), eq(externalSessions.portal, portal)))
}

/** Which login is saved and when, from our DB only. */
export async function savedLoginInfo(orgId: string, portal: string): Promise<SavedLoginInfo | null> {
  const row = await db.query.externalSessions.findFirst({
    columns: { loginEmail: true, loginSavedAt: true },
    where: and(eq(externalSessions.orgId, orgId), eq(externalSessions.portal, portal)),
  })
  if (!row?.loginEmail || !row.loginSavedAt) return null
  return { email: row.loginEmail, savedAt: row.loginSavedAt }
}

function parseLogin(value: string | undefined): PortalLogin | null {
  if (!value) return null
  try {
    const parsed: unknown = JSON.parse(value)
    if (
      parsed &&
      typeof parsed === "object" &&
      "email" in parsed &&
      "password" in parsed &&
      typeof parsed.email === "string" &&
      typeof parsed.password === "string"
    ) {
      return { email: parsed.email, password: parsed.password }
    }
  } catch {
    // not JSON
  }
  return null
}
