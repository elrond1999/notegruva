import { withAuth } from "@workos-inc/authkit-nextjs"
import { Flex, Text } from "@radix-ui/themes"
import { listMemberships } from "@/lib/auth"
import { AuthControls } from "@/app/_components/auth-controls"
import { OrgSwitcher } from "@/app/_components/org-switcher"

/**
 * Who is signed in, in which organization, and the way out, at the top of
 * every Innstillinger tab. Sign-out and the org switch moved here from the
 * top bar (owner, 2026-11-28), so the bar keeps only what is used daily. The
 * switch shows only for someone in more than one organization.
 */
export async function AccountBar({ orgId }: { orgId: string }) {
  const { user } = await withAuth()
  if (!user) return null
  const memberships = await listMemberships(user.id)
  const current = memberships.find((m) => m.organizationId === orgId)
  return (
    <Flex align="center" gap="3" wrap="wrap">
      <Text size="2" color="gray">
        Innlogget som <Text weight="medium">{user.email}</Text>
        {memberships.length <= 1 && current && (
          <>
            {" "}
            i <Text weight="medium">{current.organizationName}</Text>
          </>
        )}
      </Text>
      {memberships.length > 1 && <OrgSwitcher currentOrgId={orgId} memberships={memberships} />}
      <AuthControls />
    </Flex>
  )
}
