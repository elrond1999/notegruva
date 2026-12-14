import { expect, it } from "vitest"
import { matchParts } from "./match-parts"

function version(id: string, bars: number | null, approved = false) {
  return { id, name: id, bars, approved, source: "homr" }
}
function part(first: ReturnType<typeof version>, ...rest: ReturnType<typeof version>[]) {
  return { current: first, versions: [first, ...rest] }
}

it("uses a matching older revision and skips only voices without a match", () => {
  const older = version("older", 62)
  const result = matchParts([
    part(version("flute", 62)),
    part(version("clarinet", 63)),
    part(version("cornet", 63), older),
    part(version("horn", 62)),
  ])
  expect(result.ensemble.map((r) => r.id)).toEqual(["flute", "older", "horn"])
  expect(result.switched).toEqual([older])
  expect(result.skipped).toEqual(["clarinet"])
})

it("counts voices once and breaks ties by selected versions", () => {
  const result = matchParts([
    part(version("one", 8), version("old", 8), version("other", 9)),
    part(version("two", 9), version("prior", 8)),
    part(version("three", 9), version("draft", 8)),
  ])
  expect(result.bars).toBe(9)
  expect(result.switched.map((r) => r.id)).toEqual(["other"])
})

it("keeps compatible choices and prefers approved alternatives", () => {
  const result = matchParts([
    part(version("a", 4), version("b", 4, true)),
    part(version("c", 5), version("d", 4), version("e", 4, true)),
    part(version("unknown", null)),
  ])
  expect(result.ensemble.map((r) => r.id)).toEqual(["a", "e"])
  expect(result.skipped).toEqual(["unknown"])
})

it("does not combine unrelated lengths", () => {
  expect(matchParts([part(version("a", 3)), part(version("b", 4))]).ensemble).toHaveLength(1)
})
