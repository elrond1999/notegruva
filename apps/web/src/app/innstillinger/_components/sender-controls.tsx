"use client"

import { useState, useTransition } from "react"
import { Button, Flex, Text } from "@radix-ui/themes"
import { approveSender, revokeSender } from "../actions"

/**
 * Approve an unapproved sender straight from the delivery log. `heldCount` is
 * what the button promises: approving replays those files immediately, so the
 * label says so rather than leaving the director to wonder whether they must
 * also ask for a resend.
 */
export function ApproveSenderButton({
  address,
  heldCount,
}: {
  address: string
  heldCount: number
}) {
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function approve() {
    const question =
      heldCount > 0
        ? `Godkjenn ${address}? De ${heldCount} vedlagte filene blir behandlet med en gang.`
        : `Godkjenn ${address}? De kan da sende noter hit.`
    if (!confirm(question)) return

    startTransition(async () => {
      try {
        const result = await approveSender(address)
        setError(
          result.failed > 0
            ? `Godkjent, men ${result.failed} leveranse(r) kunne ikke hentes fram igjen.`
            : null,
        )
      } catch {
        setError("Klarte ikke å godkjenne. Kontoen har kanskje ikke tilgang.")
      }
    })
  }

  return (
    <Flex direction="column" gap="1" align="start">
      <Button size="1" variant="soft" onClick={approve} loading={pending}>
        {heldCount > 0 ? `Godkjenn og behandle ${heldCount} filer` : "Godkjenn avsender"}
      </Button>
      {error && (
        <Text size="1" color="red">
          {error}
        </Text>
      )}
    </Flex>
  )
}

/** Remove an approved address. Members aren't listed here — their access comes
 *  from WorkOS membership, not from this table. */
export function RevokeSenderButton({ address }: { address: string }) {
  const [pending, startTransition] = useTransition()

  function revoke() {
    if (!confirm(`Fjern ${address}? De kan da ikke sende noter hit lenger.`)) return
    startTransition(async () => {
      await revokeSender(address)
    })
  }

  return (
    <Button size="1" variant="ghost" color="gray" onClick={revoke} loading={pending}>
      Fjern
    </Button>
  )
}
