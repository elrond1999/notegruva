import { describe, expect, it } from "vitest"
import { parseBatchId } from "@/ops/commands/music-pass"
import { parseOrg, parseWaiting } from "@/ops/commands/music-read-all"
import { parseDays } from "@/ops/commands/music-report"

describe("music-pass flags", () => {
  it("takes an id and refuses anything else before the command runs", () => {
    expect(parseBatchId("aB3dE6gH9jK2mN5pQ8sT1")).toBe("aB3dE6gH9jK2mN5pQ8sT1")
    for (const bad of ["", "abc", "a b c d e f", "x'; drop table files; --"]) {
      expect(() => parseBatchId(bad)).toThrow(/batch id/)
    }
  })
})

describe("music-report flags", () => {
  it("takes a whole number of days", () => {
    expect(parseDays("30")).toBe(30)
    for (const bad of ["0", "-1", "1.5", "many", "400"]) expect(() => parseDays(bad)).toThrow(/days/)
  })
})

describe("music-read-all flags", () => {
  it("takes an org id, and a queue level a page can be read within", () => {
    expect(parseOrg("org_01ABCDEFGHJKMNPQRSTVWXYZ00")).toBe("org_01ABCDEFGHJKMNPQRSTVWXYZ00")
    expect(() => parseOrg("notegruva")).toThrow(/org id/)
    expect(parseWaiting("100")).toBe(100)
    for (const bad of ["0", "1.5", "301", "all"]) expect(() => parseWaiting(bad)).toThrow(/whole number/)
  })
})
