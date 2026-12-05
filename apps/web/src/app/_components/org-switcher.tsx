"use client"

import { useTransition } from "react"
import { DropdownMenu, Button } from "@radix-ui/themes"
import { selectOrganization } from "./org-actions"

interface OrgOption {
  organizationId: string
  organizationName: string
}

/**
 * Organization switcher in Innstillinger (`AccountBar`), shown only when the
 * user belongs to more than one org. The active org is the trigger label; picking another calls
 * selectOrganization, which re-mints the session and reloads into the app.
 */
export function OrgSwitcher({
  currentOrgId,
  memberships,
}: {
  currentOrgId: string
  memberships: OrgOption[]
}) {
  const [pending, startTransition] = useTransition()
  const current = memberships.find((m) => m.organizationId === currentOrgId)

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        <Button size="1" variant="soft" color="gray" loading={pending}>
          {current?.organizationName ?? "Organisasjon"}
          <DropdownMenu.TriggerIcon />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content>
        {memberships.map((m) => (
          <DropdownMenu.CheckboxItem
            key={m.organizationId}
            checked={m.organizationId === currentOrgId}
            disabled={m.organizationId === currentOrgId || pending}
            onSelect={() =>
              startTransition(() => {
                void selectOrganization(m.organizationId)
              })
            }
          >
            {m.organizationName}
          </DropdownMenu.CheckboxItem>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  )
}
