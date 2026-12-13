import { withAuth } from "@workos-inc/authkit-nextjs"
import { listMemberships } from "@/lib/auth"
import { selectOrganization } from "./org-actions"
import { signOutAction } from "./auth-actions"
import { UserMenuView } from "./user-menu-view"

/**
 * The top bar's user menu, with the signed-in person and their organizations
 * filled in. `currentOrgId` is null before an org is chosen: then the menu
 * holds only the email and "Logg ut". Renders nothing without a session.
 */
export async function UserMenu({ currentOrgId }: { currentOrgId: string | null }) {
  const { user } = await withAuth()
  if (!user) return null
  const memberships = currentOrgId ? await listMemberships(user.id) : []
  return (
    <UserMenuView
      email={user.email}
      currentOrgId={currentOrgId}
      memberships={memberships.map(({ organizationId, organizationName }) => ({ organizationId, organizationName }))}
      onSelectOrg={selectOrganization}
      onSignOut={signOutAction}
    />
  )
}
