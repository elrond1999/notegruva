import { describe, expect, it } from "vitest"
import { containSize, NAME_MARK_SIZE, nameMarkPlace, nextPageEdgeInset, pageEdgeInset } from "./page-edge-model"

describe("pageEdgeInset", () => {
  it("is half the room beside a page that is narrower than its box", () => {
    expect(pageEdgeInset({ width: 880, height: 600 }, 424)).toBe(228)
  })

  it("is 0 for a page that fills the width", () => {
    expect(pageEdgeInset({ width: 880, height: 600 }, 880)).toBe(0)
    expect(pageEdgeInset({ width: 880, height: 600 }, 900)).toBe(0)
  })

  it("takes an upright A4 sheet while the image has not loaded", () => {
    // 600 high gives a sheet 424 wide.
    expect(pageEdgeInset({ width: 880, height: 600 }, 0)).toBe(228)
  })

  it("guesses 0 in a box an A4 sheet fills", () => {
    expect(pageEdgeInset({ width: 300, height: 600 }, 0)).toBe(0)
  })

  it("is 0 before the box has a size", () => {
    expect(pageEdgeInset({ width: 0, height: 0 }, 0)).toBe(0)
  })
})

describe("containSize", () => {
  it("scales a small image up to the box's height", () => {
    // An upright page of 600 x 849 in a box 880 x 600.
    expect(containSize({ width: 880, height: 600 }, { width: 600, height: 849 })).toEqual({
      width: 424,
      height: 600,
    })
  })

  it("scales a large image down to the box's width", () => {
    expect(containSize({ width: 400, height: 900 }, { width: 1600, height: 2263 })).toEqual({
      width: 400,
      height: 566,
    })
  })

  it("is null before the box or the image has a size", () => {
    expect(containSize({ width: 0, height: 600 }, { width: 600, height: 849 })).toBeNull()
    expect(containSize({ width: 880, height: 600 }, { width: 0, height: 0 })).toBeNull()
  })
})

describe("nextPageEdgeInset", () => {
  it("takes a guess when there is nothing yet", () => {
    expect(nextPageEdgeInset(null, { inset: 228, loaded: false })).toBe(228)
  })

  it("keeps the last page's inset while the next image loads", () => {
    expect(nextPageEdgeInset(110, { inset: 228, loaded: false })).toBe(110)
  })

  it("takes the inset of a loaded image", () => {
    expect(nextPageEdgeInset(110, { inset: 40, loaded: true })).toBe(40)
  })
})

describe("nameMarkPlace", () => {
  // A page 400 wide in a box 880 wide: 240 of margin on each side.
  const sheet = { left: 240, top: 0, width: 400, height: 560 }

  it("stands in the left margin, level with the name", () => {
    const place = nameMarkPlace(sheet, 880, { yFrac: 0.1, side: "left" })
    expect(place.inside).toBe(false)
    expect(place.left + NAME_MARK_SIZE.width).toBeLessThan(sheet.left)
    // The name is 56 down the page; the mark's middle is within a pixel of it.
    expect(Math.abs(place.top + NAME_MARK_SIZE.height / 2 - 56)).toBeLessThanOrEqual(1)
  })

  it("stands in the right margin for a name on the right", () => {
    const place = nameMarkPlace(sheet, 880, { yFrac: 0.1, side: "right" })
    expect(place.inside).toBe(false)
    expect(place.left).toBeGreaterThan(sheet.left + sheet.width)
  })

  it("goes just inside the page's edge when there is no margin", () => {
    const full = { left: 0, top: 80, width: 390, height: 290 }
    const left = nameMarkPlace(full, 390, { yFrac: 0.5, side: "left" })
    expect(left.inside).toBe(true)
    expect(left.left).toBeGreaterThanOrEqual(0)
    expect(left.left).toBeLessThan(10)
    const right = nameMarkPlace(full, 390, { yFrac: 0.5, side: "right" })
    expect(right.inside).toBe(true)
    expect(right.left + NAME_MARK_SIZE.width).toBeLessThanOrEqual(390)
  })

  it("stays within the page's height", () => {
    expect(nameMarkPlace(sheet, 880, { yFrac: 0, side: "left" }).top).toBe(0)
    expect(nameMarkPlace(sheet, 880, { yFrac: 1, side: "left" }).top).toBe(560 - NAME_MARK_SIZE.height)
  })
})
