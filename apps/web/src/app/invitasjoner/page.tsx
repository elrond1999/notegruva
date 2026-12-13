export const dynamic = "force-dynamic"

import { Flex } from "@radix-ui/themes"
import { withAuth } from "@workos-inc/authkit-nextjs"
import { listPendingInvitations } from "@/lib/invitations"
import { InvitationList } from "../_components/invitation-list"

/** The invitations the signed-in person has received (UC-7b). */
export default async function InvitasjonerPage() {
  const { user } = await withAuth({ ensureSignedIn: true })
  const invitations = await listPendingInvitations(user)

  return (
    <Flex direction="column" gap="5">
      <Flex direction="column" gap="2">
        <span className="editorial-eyebrow">Meg</span>
        <h1 className="editorial-title" style={{ fontSize: "clamp(36px, 5vw, 56px)", margin: 0 }}>
          Invitasjoner
        </h1>
      </Flex>
      <InvitationList invitations={invitations} emptyText="Du har ingen ventende invitasjoner." />
    </Flex>
  )
}
