import { describe, it, expect } from "vitest"
import { uprightPlace } from "./turned-lines.js"

/** A box as Paddle gives it: four corners, clockwise from the top left. */
const box = (left: number, top: number, right: number, bottom: number): number[][] => [
  [left, top],
  [right, top],
  [right, bottom],
  [left, bottom],
]

describe("uprightPlace", () => {
  // The upright page is 1000 wide and 600 tall. A label running bottom to top
  // at x 100, centred at y 400, is 20 thick and 80 long.
  it("places a line read turned 90° (clockwise)", () => {
    // Turned clockwise the page is 600 wide: (x, y) lands at (600 - y, x).
    expect(uprightPlace(box(160, 90, 240, 110), 90, 1000, 600)).toEqual({ centerX: 100, centerY: 400, height: 20 })
  })

  it("places a line read turned -90°", () => {
    // Turned the other way, (x, y) lands at (y, 1000 - x).
    expect(uprightPlace(box(360, 890, 440, 910), -90, 1000, 600)).toEqual({ centerX: 100, centerY: 400, height: 20 })
  })

  it("places a line read upside down", () => {
    // (x, y) lands at (1000 - x, 600 - y).
    expect(uprightPlace(box(860, 190, 940, 210), 180, 1000, 600)).toEqual({ centerX: 100, centerY: 400, height: 20 })
  })
})
