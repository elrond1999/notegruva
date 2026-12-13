import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Flex, Heading } from "@radix-ui/themes"
import { InvitationListView, type InvitationItem } from "./invitation-list-view"

export default { title: "Invitation List" } satisfies Meta

const INVITES: InvitationItem[] = [
  {
    id: "inv_a",
    organizationName: "Strandvik Musikkforening",
    inviterName: "Kari Nordmann",
    expiresAt: "2026-12-20T12:00:00Z",
  },
  { id: "inv_b", organizationName: "Fjellby Skolekorps", inviterName: null, expiresAt: "2026-12-27T12:00:00Z" },
]

const noop = async () => {}
const fail = async () => {
  throw new Error("revoked")
}

export const Two: StoryFn = () => <InvitationListView invitations={INVITES} onAccept={noop} onDecline={noop} />
export const None: StoryFn = () => (
  <InvitationListView
    invitations={[]}
    onAccept={noop}
    onDecline={noop}
    emptyText="Du har ingen ventende invitasjoner."
  />
)
/** Bli med failed: the invitation was withdrawn meanwhile. Click Bli med to see it. */
export const AcceptFails: StoryFn = () => (
  <InvitationListView invitations={INVITES.slice(0, 1)} onAccept={fail} onDecline={noop} />
)
/** Above the org picker, before an org is chosen. */
export const AbovePicker: StoryFn = () => (
  <Flex direction="column" align="center" gap="3" pt="6">
    <Heading size="5">Du er invitert</Heading>
    <InvitationListView invitations={INVITES.slice(0, 1)} onAccept={noop} onDecline={noop} />
  </Flex>
)
