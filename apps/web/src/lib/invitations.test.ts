import { beforeEach, describe, expect, it, vi } from "vitest"
import type { InvitationRecord } from "@/lib/invitations"

const getInvitation = vi.fn<(id: string) => Promise<InvitationRecord>>()
vi.mock("@workos-inc/authkit-nextjs", () => ({
  withAuth: vi.fn(),
  getWorkOS: () => ({ userManagement: { getInvitation } }),
}))
vi.mock("@/lib/log", () => ({ logger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) }))

const { InvitationError, openInvitationFor, pendingFor } = await import("@/lib/invitations")

const NOW = new Date("2026-12-13T12:00:00Z")

function inv(over: Partial<InvitationRecord> = {}): InvitationRecord {
  return {
    id: "inv_1",
    email: "kari@example.no",
    state: "pending",
    expiresAt: "2026-12-20T12:00:00Z",
    organizationId: "org_a",
    inviterUserId: null,
    ...over,
  }
}

describe("pendingFor", () => {
  it("keeps a pending invitation to the user's address, ignoring case", () => {
    expect(pendingFor([inv({ email: "Kari@Example.NO " })], "kari@example.no", new Set(), NOW)).toHaveLength(1)
  })

  it("drops accepted, revoked, expired and past-expiry invitations", () => {
    const list = [
      inv({ id: "a", state: "accepted" }),
      inv({ id: "b", state: "revoked" }),
      inv({ id: "c", state: "expired" }),
      inv({ id: "d", expiresAt: "2026-12-13T11:59:00Z" }),
    ]
    expect(pendingFor(list, "kari@example.no", new Set(), NOW)).toEqual([])
  })

  it("drops one for another address on the same domain", () => {
    expect(pendingFor([inv({ email: "ola@example.no" })], "kari@example.no", new Set(), NOW)).toEqual([])
  })

  it("drops app-wide invitations and orgs the user is already in", () => {
    const list = [inv({ id: "a", organizationId: null }), inv({ id: "b", organizationId: "org_a" })]
    expect(pendingFor(list, "kari@example.no", new Set(["org_a"]), NOW)).toEqual([])
  })

  it("keeps one per org, the longest lasting, and sorts soonest to expire first", () => {
    const list = [
      inv({ id: "a1", organizationId: "org_a", expiresAt: "2026-12-15T00:00:00Z" }),
      inv({ id: "a2", organizationId: "org_a", expiresAt: "2026-12-25T00:00:00Z" }),
      inv({ id: "b", organizationId: "org_b", expiresAt: "2026-12-18T00:00:00Z" }),
    ]
    expect(pendingFor(list, "kari@example.no", new Set(), NOW).map((i) => i.id)).toEqual(["b", "a2"])
  })
})

describe("openInvitationFor", () => {
  // Braces: a function returned from beforeEach runs as cleanup, and
  // mockReset returns the mock itself.
  beforeEach(() => {
    getInvitation.mockReset()
  })

  it("returns the org of an open invitation to the user", async () => {
    getInvitation.mockResolvedValue(inv({ expiresAt: "2999-01-01T00:00:00Z" }))
    expect(await openInvitationFor({ email: "kari@example.no" }, "inv_1")).toBe("org_a")
  })

  it("refuses an invitation for someone else", async () => {
    getInvitation.mockResolvedValue(inv({ email: "ola@example.no", expiresAt: "2999-01-01T00:00:00Z" }))
    await expect(openInvitationFor({ email: "kari@example.no" }, "inv_1")).rejects.toBeInstanceOf(InvitationError)
  })

  it("refuses one that is no longer pending", async () => {
    getInvitation.mockResolvedValue(inv({ state: "revoked", expiresAt: "2999-01-01T00:00:00Z" }))
    await expect(openInvitationFor({ email: "kari@example.no" }, "inv_1")).rejects.toBeInstanceOf(InvitationError)
  })

  it("refuses an id WorkOS does not know", async () => {
    getInvitation.mockImplementation(async () => {
      throw new Error("404")
    })
    await expect(openInvitationFor({ email: "kari@example.no" }, "inv_x")).rejects.toBeInstanceOf(InvitationError)
  })
})
