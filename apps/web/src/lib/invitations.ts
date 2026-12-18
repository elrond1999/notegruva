/**
 * Invitations a signed-in person has received (UC-7b). They live in WorkOS:
 * a director sends them from the members table, and WorkOS emails a link. A
 * person who already has an account and signs in without that link would
 * never join, so the app lists their pending invitations itself and accepts
 * one on request. See docs/spec/organizations.md, *Received invitations*.
 */
import { getWorkOS } from "@workos-inc/authkit-nextjs"
import { getOrganizationName, listMemberships } from "@/lib/auth"
import { logger } from "@/lib/log"

const log = logger("server")

/** The parts of a WorkOS invitation we read. */
export interface InvitationRecord {
  id: string
  email: string
  state: "pending" | "accepted" | "expired" | "revoked"
  expiresAt: string
  organizationId: string | null
  inviterUserId: string | null
}

/** A pending invitation as the pages show it. */
export interface PendingInvitation {
  id: string
  organizationId: string
  organizationName: string
  /** Who sent it, when WorkOS knows. */
  inviterName: string | null
  expiresAt: string
}

/** Thrown when an invitation may not be accepted or declined by this user. */
export class InvitationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InvitationError"
  }
}

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Whether the user may act on the invitation: it is pending, not past its
 * expiry, for an organization, and sent to exactly their address. WorkOS lets
 * a work-domain invitation be taken by another address on the domain; we do
 * not, since WorkOS leaves the "is it meant for you" check to the app.
 */
export function isOpenFor(
  invitation: InvitationRecord,
  email: string,
  now: Date,
): invitation is InvitationRecord & { organizationId: string } {
  return (
    invitation.state === "pending" &&
    invitation.organizationId !== null &&
    new Date(invitation.expiresAt).getTime() > now.getTime() &&
    sameEmail(invitation.email, email)
  )
}

/** The invitations the user can still accept: open for them, one per org, and
 *  not for an org they are already in. Soonest to expire first. */
export function pendingFor(
  invitations: InvitationRecord[],
  email: string,
  memberOrgIds: ReadonlySet<string>,
  now: Date,
): (InvitationRecord & { organizationId: string })[] {
  const byOrg = new Map<string, InvitationRecord & { organizationId: string }>()
  for (const inv of invitations) {
    if (!isOpenFor(inv, email, now) || memberOrgIds.has(inv.organizationId)) continue
    const seen = byOrg.get(inv.organizationId)
    // Two invitations to one org: keep the one that lasts longest.
    if (!seen || seen.expiresAt < inv.expiresAt) byOrg.set(inv.organizationId, inv)
  }
  return [...byOrg.values()].sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))
}

// The menu's count reads this on every page, so it is cached like memberships.
// Keyed by user id; accepting or declining drops the entry.
const INVITATIONS_TTL_MS = 60_000
const cache = new Map<string, { list: PendingInvitation[]; expiresAt: number }>()

export function forgetInvitations(userId: string): void {
  cache.delete(userId)
}

async function inviterName(userId: string | null): Promise<string | null> {
  if (!userId) return null
  try {
    const u = await getWorkOS().userManagement.getUser(userId)
    return [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email
  } catch {
    return null
  }
}

/** The user's pending invitations, from WorkOS. Cached for a minute. */
export async function listPendingInvitations(user: { id: string; email: string }): Promise<PendingInvitation[]> {
  const cached = cache.get(user.id)
  if (cached && cached.expiresAt > Date.now()) return cached.list

  const [page, memberships] = await Promise.all([
    getWorkOS().userManagement.listInvitations({ email: user.email, limit: 100 }),
    listMemberships(user.id),
  ])
  const open = pendingFor(page.data, user.email, new Set(memberships.map((m) => m.organizationId)), new Date())
  const list = await Promise.all(
    open.map(async (inv) => ({
      id: inv.id,
      organizationId: inv.organizationId,
      organizationName: await getOrganizationName(inv.organizationId),
      inviterName: await inviterName(inv.inviterUserId),
      expiresAt: inv.expiresAt,
    })),
  )
  cache.set(user.id, { list, expiresAt: Date.now() + INVITATIONS_TTL_MS })
  return list
}

/** {@link listPendingInvitations} for chrome on every page: a WorkOS failure
 *  logs and shows no invitations rather than breaking the page. */
export async function pendingInvitationsOrNone(user: { id: string; email: string }): Promise<PendingInvitation[]> {
  try {
    return await listPendingInvitations(user)
  } catch (err) {
    log.warn("Could not list pending invitations", {
      error: err instanceof Error ? err.message : String(err),
    })
    return []
  }
}

/** Fetch the invitation fresh and check the user may act on it. Returns its
 *  organization id. Throws {@link InvitationError} otherwise. */
export async function openInvitationFor(user: { email: string }, invitationId: string): Promise<string> {
  let invitation: InvitationRecord
  try {
    invitation = await getWorkOS().userManagement.getInvitation(invitationId)
  } catch {
    throw new InvitationError("Fant ikke invitasjonen")
  }
  if (!isOpenFor(invitation, user.email, new Date())) {
    throw new InvitationError("Invitasjonen er ikke lenger gyldig for denne kontoen")
  }
  return invitation.organizationId
}
