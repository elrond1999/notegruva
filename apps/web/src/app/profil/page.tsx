export const dynamic = "force-dynamic"

import { Flex } from "@radix-ui/themes"
import { getWorkOS, withAuth } from "@workos-inc/authkit-nextjs"
import { getOrgId, listMemberships } from "@/lib/auth"
import { updateProfile } from "./actions"
import { ProfileView } from "./_components/profile-view"

/**
 * The signed-in person's own page (UC-7b). The name is read from WorkOS, not
 * the session: the session keeps the old name until it refreshes, so after a
 * save it would show what was there before.
 */
export default async function ProfilPage() {
  const { user } = await withAuth({ ensureSignedIn: true })
  const [fresh, memberships, orgId] = await Promise.all([
    getWorkOS().userManagement.getUser(user.id),
    listMemberships(user.id),
    getOrgId(),
  ])

  return (
    <Flex direction="column" gap="5">
      <Flex direction="column" gap="2">
        <span className="editorial-eyebrow">Meg</span>
        <h1 className="editorial-title" style={{ fontSize: "clamp(36px, 5vw, 56px)", margin: 0 }}>
          Min profil
        </h1>
      </Flex>
      <ProfileView
        firstName={fresh.firstName ?? ""}
        lastName={fresh.lastName ?? ""}
        email={fresh.email}
        memberships={memberships}
        currentOrgId={orgId}
        onSave={updateProfile}
      />
    </Flex>
  )
}
