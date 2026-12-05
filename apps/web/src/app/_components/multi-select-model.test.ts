import { describe, expect, it } from "vitest"
import {
  extendSelection,
  neighborInDirection,
  presentSelection,
  toggleSelection,
  type ItemBox,
} from "./multi-select-model"

const ids = ["a", "b", "c", "d", "e"]
const sorted = (s: ReadonlySet<string>) => [...s].sort()

describe("toggleSelection", () => {
  it("toggles one id on a plain click", () => {
    expect(sorted(toggleSelection(new Set(), ids, null, "b", false))).toEqual(["b"])
    expect(sorted(toggleSelection(new Set(["b"]), ids, "b", "b", false))).toEqual([])
  })

  it("spreads the anchor's state over a shift-click run, in either direction", () => {
    expect(sorted(toggleSelection(new Set(["b"]), ids, "b", "d", true))).toEqual(["b", "c", "d"])
    expect(sorted(toggleSelection(new Set(["d"]), ids, "d", "b", true))).toEqual(["b", "c", "d"])
    // After an untick, the run is unticked.
    expect(sorted(toggleSelection(new Set(["a", "c", "d"]), ids, "b", "d", true))).toEqual(["a"])
  })

  it("falls back to a toggle when the anchor left the page", () => {
    expect(sorted(toggleSelection(new Set(["x"]), ids, "x", "c", true))).toEqual(["c", "x"])
  })
})

describe("extendSelection", () => {
  it("adds the run from the anchor and keeps the rest", () => {
    expect(sorted(extendSelection(new Set(["e"]), ids, "a", "c"))).toEqual(["a", "b", "c", "e"])
  })
})

describe("presentSelection", () => {
  it("drops ids no longer on the page", () => {
    expect(sorted(presentSelection(new Set(["a", "gone"]), ids))).toEqual(["a"])
  })
})

describe("neighborInDirection", () => {
  // Two grids: a 3-column one (a b c / d e), then a 4-column one lower down
  // with narrower items (f g h i).
  const box = (id: string, left: number, top: number, width = 100): ItemBox => ({ id, left, top, width, height: 130 })
  const boxes = [
    box("a", 0, 0),
    box("b", 110, 0),
    box("c", 220, 0),
    box("d", 0, 140),
    box("e", 110, 140),
    box("f", 0, 400, 75),
    box("g", 80, 400, 75),
    box("h", 160, 400, 75),
    box("i", 240, 400, 75),
  ]

  it("walks page order left and right, wrapping rows", () => {
    expect(neighborInDirection(boxes, "c", "right")).toBe("d")
    expect(neighborInDirection(boxes, "d", "left")).toBe("c")
    expect(neighborInDirection(boxes, "a", "left")).toBeNull()
  })

  it("goes to the nearest row and the closest column up and down", () => {
    expect(neighborInDirection(boxes, "b", "down")).toBe("e")
    expect(neighborInDirection(boxes, "c", "down")).toBe("e")
    expect(neighborInDirection(boxes, "e", "up")).toBe("b")
    expect(neighborInDirection(boxes, "a", "up")).toBeNull()
  })

  it("crosses into the next grid", () => {
    expect(neighborInDirection(boxes, "e", "down")).toBe("h")
    expect(neighborInDirection(boxes, "i", "up")).toBe("e")
    expect(neighborInDirection(boxes, "i", "down")).toBeNull()
  })
})
