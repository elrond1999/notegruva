import { afterEach, describe, expect, it, vi } from "vitest"
import { assertDirector, forgetMemberships, NotDirectorError, resolveOrgContext } from "./auth"

const { withAuth, listOrganizationMemberships } = vi.hoisted(() => ({
  withAuth: vi.fn(),
  listOrganizationMemberships: vi.fn(),
}))
vi.mock("@workos-inc/authkit-nextjs", () => ({
  withAuth,
  getWorkOS: () => ({ userManagement: { listOrganizationMemberships } }),
}))

const user = { id: "test-user" }
const membership = { organizationId: "staging-org", organizationName: "Staging", status: "active", role: { slug: "member" } }

describe("staging organization access", () => {
  afterEach(() => {
    vi.resetAllMocks()
    vi.unstubAllEnvs()
    forgetMemberships(user.id)
  })

  it("checks active membership even when the session has an organization claim", async () => {
    vi.stubEnv("NOTEGRUVA_APPROVED_ORGANIZATION_ID", membership.organizationId)
    withAuth.mockResolvedValue({ user, organizationId: "other-org", role: "admin" })
    listOrganizationMemberships.mockResolvedValue({ data: [{ ...membership, status: "inactive" }] })

    await expect(resolveOrgContext()).resolves.toEqual({ status: "none" })
  })

  it("uses the member's staging role when the session has an admin role in another organization", async () => {
    vi.stubEnv("NOTEGRUVA_APPROVED_ORGANIZATION_ID", membership.organizationId)
    withAuth.mockResolvedValue({ user, organizationId: "other-org", role: "admin" })
    listOrganizationMemberships.mockResolvedValue({ data: [membership] })

    await expect(resolveOrgContext()).resolves.toEqual({ status: "ok", orgId: membership.organizationId })
    await expect(assertDirector()).rejects.toBeInstanceOf(NotDirectorError)
  })
})
