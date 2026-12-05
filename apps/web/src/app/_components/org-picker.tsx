"use client"

import { useState, useTransition } from "react"
import { Flex, Heading, Text, Button, Card } from "@radix-ui/themes"
import { selectOrganization } from "./org-actions"

interface OrgOption {
  organizationId: string
  organizationName: string
}

/**
 * Forced organization picker, shown in place of the app when a multi-org user
 * has no active org selected yet (see resolveOrgContext "select"). Every note
 * set is org-scoped, so we can't show the archive until they pick which org
 * they're working in. Picking calls selectOrganization, which re-mints the
 * session and redirects into the app.
 */
export function OrgPicker({ memberships }: { memberships: OrgOption[] }) {
  const [pending, startTransition] = useTransition()
  const [chosen, setChosen] = useState<string | null>(null)

  function choose(orgId: string) {
    setChosen(orgId)
    startTransition(() => {
      void selectOrganization(orgId)
    })
  }

  return (
    <Flex
      direction="column"
      align="center"
      justify="center"
      gap="5"
      style={{ minHeight: "60svh", textAlign: "center" }}
    >
      <Flex direction="column" align="center" gap="2">
        <Heading size="6">Velg organisasjon</Heading>
        <Text size="3" color="gray" style={{ maxWidth: "44ch" }}>
          Kontoen din har tilgang til flere organisasjoner. Velg hvilken du vil
          jobbe i.
        </Text>
      </Flex>
      <Flex direction="column" gap="3" style={{ width: "min(100%, 360px)" }}>
        {memberships.map((m) => (
          <Card key={m.organizationId} asChild>
            <button
              type="button"
              disabled={pending}
              onClick={() => choose(m.organizationId)}
              style={{ cursor: pending ? "default" : "pointer", textAlign: "left", width: "100%" }}
            >
              <Flex justify="between" align="center" gap="3">
                <Text size="3" weight="medium">
                  {m.organizationName}
                </Text>
                {pending && chosen === m.organizationId && (
                  <Text size="1" color="gray">
                    Bytter…
                  </Text>
                )}
              </Flex>
            </button>
          </Card>
        ))}
      </Flex>
    </Flex>
  )
}
