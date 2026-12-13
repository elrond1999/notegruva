import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { ProfileView, type ProfileOrg } from "./profile-view"

export default { title: "Profile" } satisfies Meta

const ORGS: ProfileOrg[] = [
  { organizationId: "org_a", organizationName: "Fjellby Skolekorps", roleSlug: "admin" },
  { organizationId: "org_b", organizationName: "Strandvik Musikkforening", roleSlug: "member" },
]

const noop = async () => {}

export const TwoOrganizations: StoryFn = () => (
  <ProfileView
    firstName="Kari"
    lastName="Nordmann"
    email="kari@example.no"
    memberships={ORGS}
    currentOrgId="org_a"
    onSave={noop}
  />
)
export const NoNameYet: StoryFn = () => (
  <ProfileView
    firstName=""
    lastName=""
    email="kari@example.no"
    memberships={ORGS.slice(0, 1)}
    currentOrgId="org_a"
    onSave={noop}
  />
)
