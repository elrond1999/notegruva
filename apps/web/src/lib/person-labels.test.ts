import { describe, expect, it } from "vitest"
import { cleanName, expiresLabel, MAX_NAME_LENGTH, roleLabel } from "@/lib/person-labels"

describe("cleanName", () => {
  it("trims and makes inner runs of spaces one", () => {
    expect(cleanName("  Kari   Anne \t")).toBe("Kari Anne")
  })

  it("keeps an empty name empty", () => {
    expect(cleanName("   ")).toBe("")
  })

  it("cuts a long name", () => {
    expect(cleanName("a".repeat(150))).toHaveLength(MAX_NAME_LENGTH)
  })
})

describe("roleLabel", () => {
  it("names the director role Administrator and anything else Medlem", () => {
    expect(roleLabel("admin")).toBe("Administrator")
    expect(roleLabel("member")).toBe("Medlem")
  })
})

describe("expiresLabel", () => {
  it("gives the day in Oslo time", () => {
    expect(expiresLabel("2026-12-19T23:30:00Z")).toBe("Gjelder til 20. desember")
  })
})
