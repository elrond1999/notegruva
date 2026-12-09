import { describe, it, expect } from "vitest"
import { parseOrgId } from "@/ops/commands/delete-org"

describe("parseOrgId", () => {
  it("takes a WorkOS organization id", () => {
    expect(parseOrgId("org_01M939XM3VR0WZHYKSYZ79CD86")).toBe("org_01M939XM3VR0WZHYKSYZ79CD86")
  })

  it("refuses anything else, so a typo stops before WorkOS or the database is asked", () => {
    for (const bad of ["", "org_", "01M939XM3VR0WZHYKSYZ79CD86", "org_01M939XM3VR0WZHYKSYZ79CD8", "user_01M939XM3VR0WZHYKSYZ79CD86", "org_01m939xm3vr0wzhykszy79cd86"]) {
      expect(() => parseOrgId(bad)).toThrow(/organization id/)
    }
  })
})
