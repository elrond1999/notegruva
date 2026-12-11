import { expect, it } from "vitest"
import { staffMargins } from "./perspective.js"

it("fits diverging margins despite an indented first system", () => {
  const staves = Array.from({ length: 9 }, (_, i) => ({
    top: 100 + i * 100, left: i === 0 ? 180 : 100 - 4 * i, right: 920 + 2 * i,
  }))
  const fit = staffMargins(staves, 1000, 1100)
  expect(fit?.left(500)).toBeCloseTo(84)
  expect(fit?.right(500)).toBeCloseTo(928)
  expect(staffMargins(staves.slice(0, 4), 1000, 1100)).toBeNull()
  expect(staffMargins(staves.map(s => ({ ...s, left: 100, right: 920 })), 1000, 1100)).toBeNull()
})
