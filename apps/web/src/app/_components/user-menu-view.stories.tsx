import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Flex, IconButton } from "@radix-ui/themes"
import { TopBarBrand } from "./top-bar-brand"
import { GearIcon } from "./gear-icon"
import { FilesNavLinkView } from "./files-nav-link-view"
import { UserMenuView, type UserMenuOrg } from "./user-menu-view"

export default { title: "User Menu" } satisfies Meta

const ORGS: UserMenuOrg[] = [
  { organizationId: "org_a", organizationName: "Fjellby Skolekorps" },
  { organizationId: "org_b", organizationName: "Strandvik Musikkforening" },
]

const noop = async () => {}

/** A copy of the top bar's right side, with the menu open. */
function TopBar({
  currentOrgId,
  memberships,
  pendingInvitations = 0,
}: {
  currentOrgId: string | null
  memberships: UserMenuOrg[]
  pendingInvitations?: number
}) {
  return (
    <div style={{ minHeight: 320 }}>
      <header className="top-bar">
        <TopBarBrand />
        <Flex align="center" gap="3" style={{ marginLeft: "auto" }}>
          {currentOrgId && (
            <>
              <FilesNavLinkView unsorted={0} />
              <IconButton size="1" variant="soft" color="gray" aria-label="Innstillinger">
                <GearIcon />
              </IconButton>
            </>
          )}
          <UserMenuView
            email="dirigent@example.no"
            currentOrgId={currentOrgId}
            memberships={memberships}
            pendingInvitations={pendingInvitations}
            onSelectOrg={noop}
            onSignOut={noop}
            defaultOpen
          />
        </Flex>
      </header>
    </div>
  )
}

export const OneOrganization: StoryFn = () => <TopBar currentOrgId="org_a" memberships={ORGS.slice(0, 1)} />
export const SeveralOrganizations: StoryFn = () => <TopBar currentOrgId="org_a" memberships={ORGS} />
export const NoOrganizationYet: StoryFn = () => <TopBar currentOrgId={null} memberships={[]} />
export const WithInvitations: StoryFn = () => (
  <TopBar currentOrgId="org_a" memberships={ORGS} pendingInvitations={2} />
)
