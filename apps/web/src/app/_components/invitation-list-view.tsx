"use client"

import { useState, useTransition } from "react"
import { Button, Card, Flex, Text } from "@radix-ui/themes"
import { expiresLabel } from "@/lib/person-labels"

export interface InvitationItem {
  id: string
  organizationName: string
  inviterName: string | null
  expiresAt: string
}

export interface InvitationListViewProps {
  invitations: InvitationItem[]
  onAccept: (id: string) => Promise<void>
  onDecline: (id: string) => Promise<void>
  /** Shown when there are none. Without it, an empty list renders nothing
   *  (above the org picker and the demo offer). */
  emptyText?: string
}

/**
 * The person's pending invitations, one card each with **Bli med** and
 * **Avslå** (UC-7b). Used on `/invitasjoner` and above the org picker and the
 * demo offer; `InvitationList` wires it to the server actions.
 */
export function InvitationListView({ invitations, onAccept, onDecline, emptyText }: InvitationListViewProps) {
  const [pending, startTransition] = useTransition()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (invitations.length === 0) {
    return emptyText ? (
      <Text size="3" color="gray">
        {emptyText}
      </Text>
    ) : null
  }

  function run(id: string, action: (id: string) => Promise<void>, kind: "accept" | "decline") {
    setBusyId(`${kind}:${id}`)
    setError(null)
    startTransition(async () => {
      try {
        await action(id)
      } catch {
        setError("Det gikk ikke. Invitasjonen kan være trukket tilbake eller utløpt.")
      } finally {
        setBusyId(null)
      }
    })
  }

  return (
    <Flex direction="column" gap="3" style={{ width: "min(100%, 520px)" }}>
      {invitations.map((inv) => (
        <Card key={inv.id}>
          <Flex justify="between" align="center" gap="4" wrap="wrap">
            <Flex direction="column" gap="1" style={{ minWidth: 0, textAlign: "left" }}>
              <Text size="3" weight="medium">
                {inv.organizationName}
              </Text>
              <Text size="2" color="gray">
                {inv.inviterName ? `Invitert av ${inv.inviterName}. ` : ""}
                {expiresLabel(inv.expiresAt)}
              </Text>
            </Flex>
            <Flex gap="2">
              <Button
                variant="soft"
                color="gray"
                disabled={pending}
                loading={pending && busyId === `decline:${inv.id}`}
                onClick={() => run(inv.id, onDecline, "decline")}
              >
                Avslå
              </Button>
              <Button
                disabled={pending}
                loading={pending && busyId === `accept:${inv.id}`}
                onClick={() => run(inv.id, onAccept, "accept")}
              >
                Bli med
              </Button>
            </Flex>
          </Flex>
        </Card>
      ))}
      {error && (
        <Text size="2" color="red">
          {error}
        </Text>
      )}
    </Flex>
  )
}
