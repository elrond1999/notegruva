"use server"

import { withAuth, switchToOrganization } from "@workos-inc/authkit-nextjs"
import { createDemoOrganization, forgetMemberships, getApprovedOrganizationId, listMemberships } from "@/lib/auth"
import { notifyDemoSignup } from "@/lib/demo-signup-notify"

/**
 * Switch the signed-in session's active organization. Used by the org picker
 * (multi-org users with no selection yet) and the user menu in the top bar.
 *
 * `switchToOrganization` re-mints the WorkOS session scoped to `orgId` and
 * redirects to `returnTo` itself. We validate membership first so a forged
 * `orgId` can't even attempt a switch into an org the user doesn't belong to
 * (WorkOS would also reject it, but this fails fast with a clear error and
 * skips the SSO/MFA redirect fallback).
 */
export async function selectOrganization(orgId: string): Promise<void> {
  const { user } = await withAuth()
  if (!user) throw new Error("Ikke innlogget")

  const memberships = await listMemberships(user.id)
  if (!memberships.some((m) => m.organizationId === orgId)) {
    throw new Error("Ugyldig organisasjon")
  }

  // Re-mints the org-scoped session and redirects to /notesett (throws
  // NEXT_REDIRECT, so nothing runs after it).
  await switchToOrganization(orgId, { returnTo: "/notesett" })
}

/** Longest org name we accept from the demo form. */
const MAX_ORG_NAME = 80

/**
 * "Start demo" for a signed-in user with no organization: make them a demo
 * org of their own, tell the Notegruva team, and switch the session into it.
 * Only for users with no org at all; anyone else already has a way in.
 * See lib/org-plan.ts for what a demo org may do.
 */
export async function startDemo(orgName: string): Promise<void> {
  if (getApprovedOrganizationId()) throw new Error("Demo er slått av")

  const { user } = await withAuth()
  if (!user) throw new Error("Ikke innlogget")

  forgetMemberships(user.id)
  if ((await listMemberships(user.id)).length > 0) {
    throw new Error("Kontoen er allerede med i en organisasjon")
  }

  const userName = [user.firstName, user.lastName].filter(Boolean).join(" ")
  const name = orgName.trim().slice(0, MAX_ORG_NAME) || userName || user.email
  const orgId = await createDemoOrganization(user.id, name)
  await notifyDemoSignup({ orgId, orgName: name, userName, userEmail: user.email })

  // Re-mints the session scoped to the new org and redirects (throws
  // NEXT_REDIRECT, so nothing runs after it).
  await switchToOrganization(orgId, { returnTo: "/notesett" })
}
