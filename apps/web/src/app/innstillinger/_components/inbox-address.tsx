"use client"

import { useState, useTransition } from "react"
import { Button, Code, Flex, Text } from "@radix-ui/themes"
import { rotateInboxAddress } from "../actions"

/**
 * The org's email ingestion address: shown large enough to read off a screen
 * while typing it into a scanner, copyable in one click, and rotatable when it
 * leaks. The address is the credential for the channel, so rotation is a real
 * action with a real consequence — hence the confirm.
 */
export function InboxAddress({ address }: { address: string }) {
  const [current, setCurrent] = useState(address)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  async function copy() {
    try {
      await navigator.clipboard.writeText(current)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard blocked (insecure context / denied) — the address is visible
      // on screen anyway, so there is nothing to recover from.
    }
  }

  function rotate() {
    if (
      !confirm(
        "Lag ny adresse? Den gamle slutter å virke med en gang, og e-post til den kommer i retur.",
      )
    ) {
      return
    }
    startTransition(async () => {
      try {
        setCurrent(await rotateInboxAddress())
        setError(null)
      } catch {
        // The action asserts the director role, so the likely cause is an
        // account without it. Say so here rather than letting the whole
        // settings page fall over into an error boundary.
        setError("Klarte ikke å lage ny adresse. Kontoen har kanskje ikke tilgang.")
      }
    })
  }

  return (
    <Flex direction="column" gap="3">
      <Flex align="center" gap="3" wrap="wrap">
        <Code size="4" variant="soft" style={{ padding: "var(--space-2) var(--space-3)" }}>
          {current}
        </Code>
        <Button size="2" variant="soft" onClick={copy}>
          {copied ? "Kopiert" : "Kopier"}
        </Button>
        <Button size="2" variant="ghost" color="gray" onClick={rotate} loading={pending}>
          Lag ny adresse
        </Button>
      </Flex>
      <Text size="2" color="gray">
        Ny adresse gjør den gamle ubrukelig med en gang. Bruk det hvis adressen
        har kommet på avveie.
      </Text>
      {error && (
        <Text size="2" color="red">
          {error}
        </Text>
      )}
    </Flex>
  )
}
