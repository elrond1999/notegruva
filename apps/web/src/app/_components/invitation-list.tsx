"use client"

import { acceptInvitation, declineInvitation } from "./invitation-actions"
import { InvitationListView, type InvitationItem } from "./invitation-list-view"

/** {@link InvitationListView} wired to the accept and decline actions. */
export function InvitationList({ invitations, emptyText }: { invitations: InvitationItem[]; emptyText?: string }) {
  return (
    <InvitationListView
      invitations={invitations}
      onAccept={acceptInvitation}
      onDecline={declineInvitation}
      emptyText={emptyText}
    />
  )
}
