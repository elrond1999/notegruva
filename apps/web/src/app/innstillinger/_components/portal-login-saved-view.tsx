"use client"

import { Button, Flex, Text } from "@radix-ui/themes"

/**
 * The saved Styreportalen login, if any, and the button that deletes it.
 * The props are display strings, so the stories need no server.
 */
export function PortalLoginSavedView({
  email,
  savedAt,
  pending,
  error,
  onForget,
}: {
  /** Null when no login is saved. */
  email: string | null
  savedAt: string | null
  pending: boolean
  error: string | null
  onForget: () => void
}) {
  if (!email) {
    return (
      <Text size="2" color="gray" style={{ maxWidth: "60ch" }}>
        Ingen lagret innlogging. Kryss av for «Husk passordet» neste gang du logger inn på
        Styreportalen, så logger Notegruva inn igjen selv når innloggingen går ut.
      </Text>
    )
  }
  return (
    <Flex direction="column" gap="3" align="start">
      <Text size="2" style={{ maxWidth: "60ch" }}>
        Notegruva har lagret passordet til <strong>{email}</strong>
        {savedAt && <> ({savedAt})</>} og logger inn igjen selv når innloggingen går ut.
        Passordet ligger kryptert hos WorkOS, ikke i Notegruvas database.
      </Text>
      <Button color="red" variant="soft" size="2" loading={pending} onClick={onForget}>
        Glem passordet
      </Button>
      {error && (
        <Text size="2" color="red">
          {error}
        </Text>
      )}
    </Flex>
  )
}
