import { describe, expect, it } from "vitest"
import {
  clampView,
  doubleTapView,
  fitContain,
  isDoubleTap,
  lockAxis,
  NO_ZOOM,
  rubberBand,
  settleView,
  swipeTurnsPage,
  zoomAround,
} from "./page-gesture-model.js"

const box = { width: 400, height: 600 }
const content = { width: 400, height: 560 }

describe("lockAxis", () => {
  it("waits until the finger has really moved", () => {
    expect(lockAxis(3, 4)).toBeNull()
  })

  it("follows the larger direction", () => {
    expect(lockAxis(20, 5)).toBe("x")
    expect(lockAxis(-5, -20)).toBe("y")
  })

  it("gives a tie to sideways", () => {
    expect(lockAxis(12, 12)).toBe("x")
  })
})

describe("rubberBand", () => {
  it("moves the page less than the finger, in the same direction", () => {
    expect(rubberBand(100, 400)).toBeGreaterThan(0)
    expect(rubberBand(100, 400)).toBeLessThan(100)
    expect(rubberBand(-100, 400)).toBeLessThan(0)
  })

  it("never goes past a quarter of the page", () => {
    expect(rubberBand(100000, 400)).toBeLessThanOrEqual(100)
  })
})

describe("swipeTurnsPage", () => {
  it("turns the page after a long slow drag", () => {
    expect(swipeTurnsPage(-150, -0.05, 400)).toBe(true)
  })

  it("stays on a short slow drag", () => {
    expect(swipeTurnsPage(-60, -0.05, 400)).toBe(false)
  })

  it("turns the page after a short flick", () => {
    expect(swipeTurnsPage(-40, -0.8, 400)).toBe(true)
  })

  it("stays when a long drag is flicked back", () => {
    expect(swipeTurnsPage(-150, 0.8, 400)).toBe(false)
  })

  it("ignores a flick too short to mean anything", () => {
    expect(swipeTurnsPage(-5, -2, 400)).toBe(false)
  })
})

describe("fitContain", () => {
  it("fits a big image inside the box", () => {
    expect(fitContain(box, { width: 2000, height: 2800 })).toEqual({ width: 400, height: 560 })
  })

  it("does not enlarge a small image", () => {
    expect(fitContain(box, { width: 200, height: 100 })).toEqual({ width: 200, height: 100 })
  })

  it("falls back to the box before the image is loaded", () => {
    expect(fitContain(box, { width: 0, height: 0 })).toEqual(box)
  })
})

describe("zoomAround", () => {
  it("keeps the point under the fingers in place", () => {
    const center = { x: 50, y: -80 }
    const view = zoomAround({ scale: 2, x: 10, y: 20 }, 3, center)
    const pagePoint = { x: (center.x - 10) / 2, y: (center.y - 20) / 2 }
    expect(pagePoint.x * view.scale + view.x).toBeCloseTo(center.x)
    expect(pagePoint.y * view.scale + view.y).toBeCloseTo(center.y)
  })
})

describe("clampView", () => {
  it("stops panning at the page's edge", () => {
    const view = clampView({ scale: 2, x: 9999, y: -9999 }, box, content)
    expect(view.x).toBe(200)
    expect(view.y).toBe(-260)
  })

  it("keeps a side centred while it is smaller than the box", () => {
    const view = clampView({ scale: 1, x: 50, y: 50 }, box, content)
    expect(view.x).toBe(0)
    expect(view.y).toBe(0)
  })
})

describe("settleView", () => {
  it("springs back to the whole page from below fit", () => {
    expect(settleView({ scale: 0.8, x: 30, y: 30 }, box, content)).toEqual(NO_ZOOM)
  })

  it("snaps to the whole page when almost there", () => {
    expect(settleView({ scale: 1.01, x: 3, y: 3 }, box, content)).toEqual(NO_ZOOM)
  })

  it("keeps a real zoom and pulls it back over the box", () => {
    expect(settleView({ scale: 2, x: 500, y: 0 }, box, content)).toEqual({ scale: 2, x: 200, y: 0 })
  })

  it("caps the zoom", () => {
    expect(settleView({ scale: 9, x: 0, y: 0 }, box, content).scale).toBe(5)
  })
})

describe("doubleTapView", () => {
  it("zooms in on the tapped spot", () => {
    const view = doubleTapView(NO_ZOOM, { x: 100, y: 100 }, box, content)
    expect(view.scale).toBe(2.5)
    expect(view.x).toBe(-150)
    expect(view.y).toBe(-150)
  })

  it("zooms back out when zoomed", () => {
    expect(doubleTapView({ scale: 3, x: 40, y: 40 }, { x: 0, y: 0 }, box, content)).toEqual(NO_ZOOM)
  })
})

describe("isDoubleTap", () => {
  const first = { x: 100, y: 100, at: 1000 }

  it("needs a tap before it", () => {
    expect(isDoubleTap(null, first)).toBe(false)
  })

  it("is two quick taps in one place", () => {
    expect(isDoubleTap(first, { x: 105, y: 95, at: 1200 })).toBe(true)
  })

  it("is not two slow taps", () => {
    expect(isDoubleTap(first, { x: 100, y: 100, at: 1400 })).toBe(false)
  })

  it("is not two taps far apart", () => {
    expect(isDoubleTap(first, { x: 200, y: 100, at: 1100 })).toBe(false)
  })
})
