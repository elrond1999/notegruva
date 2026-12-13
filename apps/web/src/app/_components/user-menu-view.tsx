"use client"

import { useTransition } from "react"
import { DropdownMenu, Flex, IconButton, Text } from "@radix-ui/themes"
import { UserIcon } from "./user-icon"

export interface UserMenuOrg {
  organizationId: string
  organizationName: string
}

export interface UserMenuViewProps {
  email: string
  /** The active org, or null before one is chosen (org picker, demo offer). */
  currentOrgId: string | null
  /** The person's organizations. The switch shows only with an active org and more than one. */
  memberships: UserMenuOrg[]
  onSelectOrg: (orgId: string) => Promise<void>
  onSignOut: () => Promise<void>
  /** Open from the start, for stories. */
  defaultOpen?: boolean
}

/**
 * The user icon at the right end of the top bar and its menu: who is signed in
 * and where, the person's own things (profile and invitations, both still to
 * come) and the way out. The organization's settings are behind the cog.
 * See docs/use-cases.md, the paragraph on the top bar.
 */
export function UserMenuView({
  email,
  currentOrgId,
  memberships,
  onSelectOrg,
  onSignOut,
  defaultOpen,
}: UserMenuViewProps) {
  const [pending, startTransition] = useTransition()
  const current = memberships.find((m) => m.organizationId === currentOrgId)
  const canSwitch = currentOrgId !== null && memberships.length > 1

  return (
    <DropdownMenu.Root defaultOpen={defaultOpen}>
      <DropdownMenu.Trigger>
        <IconButton size="1" variant="soft" color="gray" aria-label="Meg" title={email} loading={pending}>
          <UserIcon />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" size="2" style={{ minWidth: 220 }}>
        <Flex direction="column" px="3" py="1">
          <Text size="1" color="gray">
            Innlogget som
          </Text>
          <Text size="2" weight="medium" truncate>
            {email}
          </Text>
          {current && (
            <Text size="1" color="gray" truncate>
              {current.organizationName}
            </Text>
          )}
        </Flex>
        <DropdownMenu.Separator />
        {currentOrgId !== null && (
          <>
            <DropdownMenu.Item disabled shortcut="Kommer snart">
              Min profil
            </DropdownMenu.Item>
            <DropdownMenu.Item disabled shortcut="Kommer snart">
              Invitasjoner
            </DropdownMenu.Item>
          </>
        )}
        {canSwitch && (
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger disabled={pending}>Bytt organisasjon</DropdownMenu.SubTrigger>
            <DropdownMenu.SubContent>
              {memberships.map((m) => (
                <DropdownMenu.CheckboxItem
                  key={m.organizationId}
                  checked={m.organizationId === currentOrgId}
                  disabled={m.organizationId === currentOrgId || pending}
                  onSelect={() =>
                    startTransition(async () => {
                      await onSelectOrg(m.organizationId)
                    })
                  }
                >
                  {m.organizationName}
                </DropdownMenu.CheckboxItem>
              ))}
            </DropdownMenu.SubContent>
          </DropdownMenu.Sub>
        )}
        {currentOrgId !== null && <DropdownMenu.Separator />}
        <DropdownMenu.Item
          disabled={pending}
          onSelect={() =>
            startTransition(async () => {
              await onSignOut()
            })
          }
        >
          Logg ut
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  )
}
