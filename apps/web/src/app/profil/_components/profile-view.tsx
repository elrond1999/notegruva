"use client"

import { useState, useTransition } from "react"
import { Badge, Button, Card, Flex, Heading, Text, TextField } from "@radix-ui/themes"
import { MAX_NAME_LENGTH, roleLabel } from "@/lib/person-labels"

export interface ProfileOrg {
  organizationId: string
  organizationName: string
  roleSlug: string
}

export interface ProfileViewProps {
  firstName: string
  lastName: string
  email: string
  memberships: ProfileOrg[]
  currentOrgId: string
  onSave: (firstName: string, lastName: string) => Promise<void>
}

/**
 * `/profil` (UC-7b): the person's name, which they can change, their email and
 * the organizations they are in. `ProfilePage` fills it in.
 */
export function ProfileView({ firstName, lastName, email, memberships, currentOrgId, onSave }: ProfileViewProps) {
  const [first, setFirst] = useState(firstName)
  const [last, setLast] = useState(lastName)
  const [pending, startTransition] = useTransition()
  const [status, setStatus] = useState<"idle" | "saved" | "error">("idle")
  const changed = first !== firstName || last !== lastName

  function save() {
    setStatus("idle")
    startTransition(async () => {
      try {
        await onSave(first, last)
        setStatus("saved")
      } catch {
        setStatus("error")
      }
    })
  }

  return (
    <Flex direction="column" gap="5" style={{ maxWidth: 520 }}>
      <Card size="2">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <Flex direction="column" gap="3">
            <Heading size="4">Navn</Heading>
            <Flex gap="3" wrap="wrap">
              <label style={{ flex: "1 1 200px" }}>
                <Text as="div" size="2" mb="1" weight="medium">
                  Fornavn
                </Text>
                <TextField.Root
                  value={first}
                  maxLength={MAX_NAME_LENGTH}
                  autoComplete="given-name"
                  onChange={(e) => {
                    setFirst(e.target.value)
                    setStatus("idle")
                  }}
                />
              </label>
              <label style={{ flex: "1 1 200px" }}>
                <Text as="div" size="2" mb="1" weight="medium">
                  Etternavn
                </Text>
                <TextField.Root
                  value={last}
                  maxLength={MAX_NAME_LENGTH}
                  autoComplete="family-name"
                  onChange={(e) => {
                    setLast(e.target.value)
                    setStatus("idle")
                  }}
                />
              </label>
            </Flex>
            <Flex align="center" gap="3">
              <Button type="submit" disabled={!changed || pending} loading={pending}>
                Lagre
              </Button>
              {status === "saved" && (
                <Text size="2" color="green">
                  Lagret
                </Text>
              )}
              {status === "error" && (
                <Text size="2" color="red">
                  Kunne ikke lagre. Prøv igjen.
                </Text>
              )}
            </Flex>
          </Flex>
        </form>
      </Card>

      <Card size="2">
        <Flex direction="column" gap="2">
          <Heading size="4">E-post</Heading>
          <Text size="3">{email}</Text>
          <Text size="2" color="gray">
            E-postadressen kan ikke endres her ennå.
          </Text>
        </Flex>
      </Card>

      <Card size="2">
        <Flex direction="column" gap="3">
          <Heading size="4">Organisasjoner</Heading>
          {memberships.map((m) => (
            <Flex key={m.organizationId} justify="between" align="center" gap="3">
              <Flex align="center" gap="2" style={{ minWidth: 0 }}>
                <Text size="3" truncate>
                  {m.organizationName}
                </Text>
                {m.organizationId === currentOrgId && (
                  <Badge color="bronze" variant="soft">
                    Aktiv
                  </Badge>
                )}
              </Flex>
              <Text size="2" color="gray">
                {roleLabel(m.roleSlug)}
              </Text>
            </Flex>
          ))}
        </Flex>
      </Card>
    </Flex>
  )
}
