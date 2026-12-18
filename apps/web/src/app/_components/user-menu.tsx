import { withAuth } from "@workos-inc/authkit-nextjs"
import { listMemberships } from "@/lib/auth"
import { pendingInvitationsOrNone } from "@/lib/invitations"
import { selectOrganization } from "./org-actions"
import { signOutAction } from "./auth-actions"
import { UserMenuView } from "./user-menu-view"

/**
 * The top bar's user menu, with the signed-in person and their organizations
 * filled in. `currentOrgId` is null before an org is chosen: then the menu
 * holds only the email and "Logg ut" (the page lists invitations itself). Renders nothing without a session.
 */
export async function UserMenu({ currentOrgId }: { currentOrgId: string | null }) {
  const { user } = await withAuth()
  if (!user) return null
  const [memberships, invitations] = currentOrgId
    ? await Promise.all([listMemberships(user.id), pendingInvitationsOrNone(user)])
    : [[], []]
  return (
    <UserMenuView
      email={user.email}
      currentOrgId={currentOrgId}
      memberships={memberships.map(({ organizationId, organizationName }) => ({ organizationId, organizationName }))}
      pendingInvitations={invitations.length}
      onSelectOrg={selectOrganization}
      onSignOut={signOutAction}
    />
  )
}
