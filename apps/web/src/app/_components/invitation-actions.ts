"use server"

import { revalidatePath } from "next/cache"
import { getWorkOS, switchToOrganization, withAuth } from "@workos-inc/authkit-nextjs"
import { forgetMemberships } from "@/lib/auth"
import { forgetInvitations, openInvitationFor } from "@/lib/invitations"

/**
 * **Bli med** on a received invitation (UC-7b): join the org and switch the
 * session into it. The invitation is fetched fresh and must be pending and
 * sent to the signed-in address, so a forged id gets nobody into an org.
 */
export async function acceptInvitation(invitationId: string): Promise<void> {
  const { user } = await withAuth()
  if (!user) throw new Error("Ikke innlogget")

  const orgId = await openInvitationFor(user, invitationId)
  await getWorkOS().userManagement.acceptInvitation(invitationId)
  forgetMemberships(user.id)
  forgetInvitations(user.id)

  // Re-mints the session scoped to the new org and redirects (throws
  // NEXT_REDIRECT, so nothing runs after it).
  await switchToOrganization(orgId, { returnTo: "/notesett" })
}

/**
 * **Avslå**: WorkOS has no decline, so the invitation is revoked. The director
 * then sees it as withdrawn in the members table and can invite again.
 */
export async function declineInvitation(invitationId: string): Promise<void> {
  const { user } = await withAuth()
  if (!user) throw new Error("Ikke innlogget")

  await openInvitationFor(user, invitationId)
  await getWorkOS().userManagement.revokeInvitation(invitationId)
  forgetInvitations(user.id)
  revalidatePath("/", "layout")
}
