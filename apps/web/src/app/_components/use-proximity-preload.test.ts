import { describe, expect, it } from "vitest"
import { rippleOrder } from "./use-proximity-preload"

describe("rippleOrder", () => {
  it("goes outward from the center, after before before", () => {
    expect(rippleOrder(5, 2)).toEqual([2, 3, 1, 4, 0])
  })

  it("keeps going on the long side once the short side runs out", () => {
    expect(rippleOrder(5, 0)).toEqual([0, 1, 2, 3, 4])
    expect(rippleOrder(5, 4)).toEqual([4, 3, 2, 1, 0])
    expect(rippleOrder(6, 1)).toEqual([1, 2, 0, 3, 4, 5])
  })

  it("is empty when the center is out of range", () => {
    expect(rippleOrder(3, -1)).toEqual([])
    expect(rippleOrder(0, 0)).toEqual([])
  })
})
