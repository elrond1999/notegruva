/**
 * Director-account assertion for the browser-driving and destructive endpoints.
 *
 * Belt-and-suspenders on top of the proxy auth gate (`src/proxy.ts`): the gate
 * already blocks anonymous traffic, this narrows the sensitive routes to
 * sessions holding the WorkOS `admin` role in their organization. The role is
 * managed in the WorkOS dashboard (org membership → role), not in our env or
 * DB, so adding/demoting users never requires a deploy.
 *
 * Auth is enforced everywhere (including local dev), so this always asserts.
 */
import { getWorkOS, withAuth } from "@workos-inc/authkit-nextjs"
import { logger } from "@/lib/log"

const log = logger("server")

/** WorkOS role slug required for director-only routes. Roles live on the
 *  organization membership in the WorkOS dashboard; AuthKit surfaces the slug
 *  as the session's `role` claim on org-scoped sessions. */
const DIRECTOR_ROLE = "admin"

export function getApprovedOrganizationId(): string | undefined {
  return process.env.NOTEGRUVA_APPROVED_ORGANIZATION_ID?.trim() || undefined
}

/** Thrown when a request reaches a director-only handler without a matching
 *  session. Callers map this to HTTP 403. */
export class NotDirectorError extends Error {
  constructor(message = "Forbidden") {
    super(message)
    this.name = "NotDirectorError"
  }
}

/** One of the user's active organization memberships, with the org name for
 *  the picker/switcher UI. WorkOS returns the name on the membership itself, so
 *  no extra per-org lookup is needed. */
export interface OrgMembership {
  organizationId: string
  organizationName: string
  roleSlug: string
}

// Keyed by user id (so one user can't be served another's memberships).
// Short-lived: directors invite, remove and re-role members themselves (the
// members widget on /innstillinger talks to WorkOS directly, so we never see
// the change), and a removed member must not keep resolving into the org for
// long. The *active* org is session-based (the WorkOS claim), not cached here,
// so org switching takes effect immediately.
const MEMBERSHIPS_TTL_MS = 60_000
const membershipsCache = new Map<string, { list: OrgMembership[]; expiresAt: number }>()

/** The user's active organization memberships via the WorkOS API. Empty when
 *  the user belongs to no organization. */
export async function listMemberships(userId: string): Promise<OrgMembership[]> {
  const approvedOrgId = getApprovedOrganizationId()
  const cached = membershipsCache.get(userId)
  if (cached && cached.expiresAt > Date.now()) return cached.list

  const memberships = await getWorkOS().userManagement.listOrganizationMemberships({
    userId,
    organizationId: approvedOrgId,
    statuses: ["active"],
  })
  const list: OrgMembership[] = memberships.data
    .filter((m) => !approvedOrgId || (m.organizationId === approvedOrgId && m.status === "active"))
    .map((m) => ({
      organizationId: m.organizationId,
      organizationName: m.organizationName,
      roleSlug: m.role.slug,
    }))
  membershipsCache.set(userId, { list, expiresAt: Date.now() + MEMBERSHIPS_TTL_MS })
  return list
}

/** Drop the user's cached memberships, after we changed them ourselves. */
export function forgetMemberships(userId: string): void {
  membershipsCache.delete(userId)
}

/** Organization metadata key that holds the org's plan. A demo org is created
 *  with `plan: demo`; the owner opens it by setting `plan` to `full` (or
 *  deleting the key) in the WorkOS dashboard. Any other value, or no key, is
 *  full access, so every org made before demos existed stays open. */
const PLAN_METADATA_KEY = "plan"

export type OrgPlan = "demo" | "full"

// Same TTL as memberships: plans and flags are changed in the WorkOS
// dashboard, so a change there reaches the app within a minute (per machine).
const ORG_ANSWER_TTL_MS = 60_000

/**
 * Ask WorkOS something about an org, at most once a minute.
 *
 * When WorkOS cannot be reached, the last answer we had is used (and kept for
 * another minute, so a batch of pages does not ask and warn once per page): a
 * short WorkOS outage must not change what an org gets. `get` throws only when
 * there is no earlier answer on this machine.
 */
function cachedOrgAnswer<T>(what: string, ask: (orgId: string) => Promise<T>) {
  const cache = new Map<string, { answer: T; expiresAt: number }>()
  const set = (orgId: string, answer: T): void => {
    cache.set(orgId, { answer, expiresAt: Date.now() + ORG_ANSWER_TTL_MS })
  }
  const get = async (orgId: string): Promise<T> => {
    const cached = cache.get(orgId)
    if (cached && cached.expiresAt > Date.now()) return cached.answer

    let answer: T
    try {
      answer = await ask(orgId)
    } catch (err) {
      if (!cached) throw err
      log.warn(`WorkOS did not answer, using the org's last known ${what}`, {
        orgId,
        error: err instanceof Error ? err.message : String(err),
      })
      answer = cached.answer
    }
    set(orgId, answer)
    return answer
  }
  return { get, set }
}

const orgMetadata = cachedOrgAnswer<Record<string, string>>(
  "metadata",
  async (orgId) => (await getWorkOS().organizations.getOrganization(orgId)).metadata ?? {},
)

const orgFeatureFlags = cachedOrgAnswer<ReadonlySet<string>>("feature flags", async (orgId) => {
  const flags = await getWorkOS().featureFlags.listOrganizationFeatureFlags({
    organizationId: orgId,
    limit: 100,
  })
  return new Set(flags.data.filter((flag) => flag.enabled).map((flag) => flag.slug))
})

/** The org's WorkOS metadata, which holds its plan. Cached for a minute. */
export function getOrgMetadata(orgId: string): Promise<Record<string, string>> {
  return orgMetadata.get(orgId)
}

/**
 * The slugs of the WorkOS Feature Flags that are enabled for the org
 * (`lib/org-features.ts`). Cached for a minute. WorkOS works out the answer
 * from the flag's rules for the org id alone: no user and no session is
 * involved, so a worker gets the same answer as a page.
 */
export function getOrgFeatureFlags(orgId: string): Promise<ReadonlySet<string>> {
  return orgFeatureFlags.get(orgId)
}

/** The org's plan, from its WorkOS metadata. See {@link PLAN_METADATA_KEY}. */
export async function getOrgPlan(orgId: string): Promise<OrgPlan> {
  return (await getOrgMetadata(orgId))[PLAN_METADATA_KEY] === "demo" ? "demo" : "full"
}

/**
 * Create a demo organization with the user as its only member and director.
 * The org is tagged `plan: demo` so the demo limit applies until it is opened
 * in the WorkOS dashboard. If the membership can't be made, the org is
 * removed again rather than left empty. Returns the new org id.
 */
export async function createDemoOrganization(userId: string, name: string): Promise<string> {
  const workos = getWorkOS()
  const org = await workos.organizations.createOrganization({
    name,
    metadata: { [PLAN_METADATA_KEY]: "demo" },
  })
  try {
    await workos.userManagement.createOrganizationMembership({
      organizationId: org.id,
      userId,
      roleSlug: DIRECTOR_ROLE,
    })
  } catch (err) {
    await workos.organizations.deleteOrganization(org.id).catch(() => undefined)
    throw err
  }
  forgetMemberships(userId)
  orgMetadata.set(org.id, { [PLAN_METADATA_KEY]: "demo" })
  return org.id
}

/** The user's first active membership — role/org fallback for sessions whose
 *  claims don't carry them (AuthKit includes those only on org-scoped sessions).
 *  Null when the user belongs to no organization. */
async function getMembership(userId: string): Promise<OrgMembership | null> {
  return (await listMemberships(userId))[0] ?? null
}

/**
 * The org-selection state for the signed-in session. Drives the root layout:
 * - `ok`     — an org is active (session claim, or the user's only org).
 * - `select` — the user belongs to several orgs and none is active yet, so they
 *              must pick one before the app shows any (org-scoped) data.
 * - `none`   — the user belongs to no organization at all.
 */
export type OrgContext =
  | { status: "ok"; orgId: string }
  | { status: "select"; memberships: OrgMembership[] }
  | { status: "none" }

/**
 * Resolve which org the session is acting as. Prefers the WorkOS
 * `organizationId` session claim (set on org-scoped sessions, incl. after an
 * explicit switch). When absent, a single-org user is auto-resolved; a
 * multi-org user must select (the earlier "just pick the first membership"
 * behaviour silently attributed their work to an arbitrary org).
 */
export async function resolveOrgContext(): Promise<OrgContext> {
  const { user, organizationId } = await withAuth()
  if (!user) throw new NotDirectorError("Ikke innlogget")
  if (organizationId && !getApprovedOrganizationId()) {
    return { status: "ok", orgId: organizationId }
  }

  const memberships = await listMemberships(user.id)
  if (memberships.length === 0) return { status: "none" }
  if (memberships.length === 1) return { status: "ok", orgId: memberships[0].organizationId }
  return { status: "select", memberships }
}

/**
 * Email addresses of the org's active members — the allowlist for the email
 * ingestion channel (`/api/ingest/email`). Membership lives in the WorkOS
 * dashboard, so adding a director who may mail in scans never needs a deploy.
 *
 * Returned lowercased for direct comparison against an envelope sender. Not
 * cached: this gates an inbound write path, so a removed member must lose
 * access at once rather than at the next restart — and inbound mail is rare
 * enough that the extra API call costs nothing.
 */
export async function listOrgMemberEmails(orgId: string): Promise<string[]> {
  const users = await getWorkOS().userManagement.listUsers({
    organizationId: orgId,
    limit: 100,
  })
  return users.data.map((u) => u.email.trim().toLowerCase())
}

/** The organization's display name, for outbound mail. */
export async function getOrganizationName(orgId: string): Promise<string> {
  return (await getWorkOS().organizations.getOrganization(orgId)).name
}

export async function assertDirector(): Promise<void> {
  const { user, role } = await withAuth()
  if (!user) throw new NotDirectorError("Ikke innlogget")

  const sessionRole = getApprovedOrganizationId() ? undefined : role
  const roleSlug = sessionRole ?? (await getMembership(user.id))?.roleSlug
  if (roleSlug !== DIRECTOR_ROLE) {
    throw new NotDirectorError("Kontoen har ikke tilgang")
  }
}

/** Whether the session holds the director role. For rendering decisions only;
 *  mutations still go through {@link assertDirector}. */
export async function isDirector(): Promise<boolean> {
  try {
    await assertDirector()
    return true
  } catch (err) {
    if (err instanceof NotDirectorError) return false
    throw err
  }
}

/**
 * Short-lived token for the WorkOS members widget (`UsersManagement`), scoped
 * to one org. Director-only: the widget can invite, remove and re-role
 * members, and WorkOS additionally requires the `admin` role to carry the
 * `widgets:users-table:manage` permission (set in the WorkOS dashboard).
 * Tokens expire after one hour; the widget asks for a new one when needed.
 */
export async function createMembersWidgetToken(): Promise<string> {
  await assertDirector()
  const { user } = await withAuth()
  if (!user) throw new NotDirectorError("Ikke innlogget")
  const orgId = await getOrgId()
  const { token } = await getWorkOS().widgets.createToken({
    organizationId: orgId,
    userId: user.id,
    scopes: ["widgets:users-table:manage"],
  })
  return token
}

/**
 * Route-handler wrapper around assertDirector(): returns the 403 response to
 * send, or null when the session holds the director role. Keeps the
 * NotDirectorError → HTTP mapping in one place for handlers with multiple
 * methods.
 */
export async function directorGuard(): Promise<Response | null> {
  try {
    await assertDirector()
    return null
  } catch (err) {
    if (err instanceof NotDirectorError) {
      return Response.json({ error: err.message, code: "FORBIDDEN" }, { status: 403 })
    }
    throw err
  }
}

/**
 * Route-handler guard for work any member of the organization may do (such
 * as uploading to Styreportalen): returns the 403 response to send, or null
 * when the session is signed in and acts as an organization.
 */
export async function memberGuard(): Promise<Response | null> {
  try {
    if (await getOrgIdOrNull()) return null
    return Response.json({ error: "Kontoen har ikke tilgang", code: "FORBIDDEN" }, { status: 403 })
  } catch (err) {
    if (err instanceof NotDirectorError) {
      return Response.json({ error: err.message, code: "FORBIDDEN" }, { status: 403 })
    }
    throw err
  }
}

/**
 * Active WorkOS organization id for the current session, or null when none is
 * resolved — either the user has no organization (`none`) or belongs to several
 * and hasn't selected one (`select`). Both null cases are handled by the root
 * layout (no-org message / org picker); a multi-org user is never silently
 * attributed to an arbitrary org. See {@link resolveOrgContext}.
 */
export async function getOrgIdOrNull(): Promise<string | null> {
  const ctx = await resolveOrgContext()
  return ctx.status === "ok" ? ctx.orgId : null
}

/**
 * WorkOS organization id for the current session — used to attribute new note
 * sets to their owning org (`note_sets.org_id`). Throws for org-less users;
 * page traffic never gets this far (the layout gate stops it), so a throw here
 * means an API route or server action was reached by an org-less session.
 */
export async function getOrgId(): Promise<string> {
  const orgId = await getOrgIdOrNull()
  if (!orgId) {
    throw new Error("WorkOS-brukeren er ikke medlem av noen organisasjon")
  }
  return orgId
}
