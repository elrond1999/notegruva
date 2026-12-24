import { describe, it, expect } from "vitest"
import { join } from "node:path"
import sharp from "sharp"
import { detectOrientationWithProfiles } from "./detect-orient.js"
import { detectSkew } from "./detect-skew.js"
import { computeCrop, computeCropWithProfiles } from "./crop.js"
import { inkDensity, sobelEnergy, variance, linearRegression, medianAbsoluteDeviation, filterOutliersByMAD } from "@notegruva/image"
import { detectBleed } from "./detect-bleed.js"
import { trimShadowEdges } from "./detect-shadow.js"
import { clean, findCutHeader } from "./index.js"
import { splitPdf } from "../pdf/index.js"
import type { CropBox, EdgeProfiles } from "./types.js"
import { hasFixtures, privateFixtures } from "../../../../test-support/private-fixtures.js"

// ---------------------------------------------------------------------------
// Helpers to generate synthetic grayscale buffers
// ---------------------------------------------------------------------------

/** Create a uniform gray buffer. */
function uniformBuffer(width: number, height: number, value: number): Uint8Array {
  return new Uint8Array(width * height).fill(value)
}

/** Create horizontal lines pattern (like staff lines). */
function horizontalLines(
  width: number,
  height: number,
  lineSpacing = 20,
  lineThickness = 2,
): Uint8Array {
  const buf = new Uint8Array(width * height).fill(240) // white background
  for (let y = 0; y < height; y++) {
    if (y % lineSpacing < lineThickness) {
      for (let x = 0; x < width; x++) {
        buf[y * width + x] = 20 // dark line
      }
    }
  }
  return buf
}

/** Create vertical lines pattern. */
function verticalLines(
  width: number,
  height: number,
  lineSpacing = 20,
  lineThickness = 2,
): Uint8Array {
  const buf = new Uint8Array(width * height).fill(240)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x % lineSpacing < lineThickness) {
        buf[y * width + x] = 20
      }
    }
  }
  return buf
}

/**
 * Horizontal lines with a dense "title" block at the given edge.
 * Title fills 5% of height, placed inside the top/bottom 8% band.
 */
function horizontalLinesWithTitleAt(
  width: number,
  height: number,
  edge: "top" | "bottom",
): Uint8Array {
  const buf = horizontalLines(width, height)
  const titleH = Math.floor(height * 0.05)
  const startY = edge === "top" ? 2 : height - titleH - 2
  for (let y = startY; y < startY + titleH; y++) {
    for (let x = Math.floor(width * 0.2); x < Math.floor(width * 0.8); x++) {
      if ((x + y) % 2 === 0) buf[y * width + x] = 20
    }
  }
  return buf
}

/**
 * Vertical lines with a dense "title" block at the given edge.
 * Title fills 5% of width, placed inside the left/right 8% band.
 */
function verticalLinesWithTitleAt(
  width: number,
  height: number,
  edge: "left" | "right",
): Uint8Array {
  const buf = verticalLines(width, height)
  const titleW = Math.floor(width * 0.05)
  const startX = edge === "left" ? 2 : width - titleW - 2
  for (let y = Math.floor(height * 0.2); y < Math.floor(height * 0.8); y++) {
    for (let x = startX; x < startX + titleW; x++) {
      if ((x + y) % 2 === 0) buf[y * width + x] = 20
    }
  }
  return buf
}

/**
 * Horizontal lines with many small asymmetric blobs scattered between them.
 * Each blob is 10×8 px with the heavy end toward `heavyEnd`:
 *   "bottom" → 2 narrow top rows + 8 full rows → positive gravity offset ~0.042
 *   "top"    → 8 full rows + 2 narrow bottom rows → negative gravity offset ~-0.042
 *
 * Individual offset is below the old 0.05 threshold but well above the 0.02 floor.
 * Hundreds of components produce a high aggregate score (nComps × |offset| >> 1.5).
 * Blobs are evenly distributed so top/bottom density stays roughly symmetric.
 */
function horizontalLinesWithWeakGravityBlobs(
  width: number,
  height: number,
  heavyEnd: "bottom" | "top",
): Uint8Array {
  const lineSpacing = 20
  const lineThickness = 2
  const buf = horizontalLines(width, height, lineSpacing, lineThickness)

  const blobW = 8
  const blobH = 10
  const spacingX = 14

  for (let lineY = 0; lineY < height; lineY += lineSpacing) {
    const gapStart = lineY + lineThickness
    const gapEnd = lineY + lineSpacing
    if (gapEnd - gapStart < blobH + 2) continue
    const blobStartY = gapStart + Math.floor((gapEnd - gapStart - blobH) / 2)

    for (let blobX = 10; blobX + blobW < width - 10; blobX += spacingX) {
      for (let dy = 0; dy < blobH; dy++) {
        const y = blobStartY + dy
        if (y >= height) break
        const isNarrow =
          heavyEnd === "bottom" ? dy < 2 : dy >= blobH - 2
        const xStart = isNarrow ? blobX + 1 : blobX
        const xEnd = isNarrow ? blobX + blobW - 1 : blobX + blobW
        for (let x = xStart; x < xEnd; x++) {
          if (x < width) buf[y * width + x] = 20
        }
      }
    }
  }

  return buf
}

/** Create a dark rectangle on white background and return the buffer + profiles. */
function rectangleWithProfiles(
  w: number,
  h: number,
  inkLeft: number,
  inkTop: number,
  inkRight: number,
  inkBottom: number,
): { gray: Uint8Array; profiles: EdgeProfiles } {
  const gray = new Uint8Array(w * h).fill(255)
  for (let y = inkTop; y <= inkBottom; y++) {
    for (let x = inkLeft; x <= inkRight; x++) {
      gray[y * w + x] = 30
    }
  }

  const { profiles } = computeCropWithProfiles(gray, w, h)
  return { gray, profiles }
}

// ---------------------------------------------------------------------------
// Unit tests: pixels.ts
// ---------------------------------------------------------------------------

describe("pixels", () => {
  it("inkDensity returns 0 for all-white buffer", () => {
    const buf = uniformBuffer(100, 100, 255)
    expect(inkDensity(buf, 100, 0, 0, 100, 100)).toBe(0)
  })

  it("inkDensity returns 1 for all-black buffer", () => {
    const buf = uniformBuffer(100, 100, 0)
    expect(inkDensity(buf, 100, 0, 0, 100, 100)).toBe(1)
  })

  it("sobelEnergy detects horizontal edges in horizontal lines", () => {
    const buf = horizontalLines(200, 200)
    const energy = sobelEnergy(buf, 200, 200)
    // Horizontal lines produce strong horizontal edge energy
    expect(energy.horizontal).toBeGreaterThan(energy.vertical)
  })

  it("sobelEnergy detects vertical edges in vertical lines", () => {
    const buf = verticalLines(200, 200)
    const energy = sobelEnergy(buf, 200, 200)
    expect(energy.vertical).toBeGreaterThan(energy.horizontal)
  })

  it("variance is 0 for uniform array", () => {
    expect(variance([5, 5, 5, 5])).toBe(0)
  })

  it("variance is positive for non-uniform array", () => {
    expect(variance([0, 10, 0, 10])).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// Unit tests: linearRegression
// ---------------------------------------------------------------------------

describe("linearRegression", () => {
  it("fits a perfect line", () => {
    const xs = [0, 1, 2, 3, 4]
    const ys = [2, 4, 6, 8, 10]
    const result = linearRegression(xs, ys)
    expect(result.slope).toBeCloseTo(2)
    expect(result.intercept).toBeCloseTo(2)
    expect(result.rSquared).toBeCloseTo(1)
  })

  it("skips -1 values", () => {
    const xs = [0, 1, 2, 3, 4]
    const ys = [2, -1, 6, -1, 10]
    const result = linearRegression(xs, ys)
    expect(result.slope).toBeCloseTo(2)
    expect(result.rSquared).toBeCloseTo(1)
  })

  it("returns zero slope for constant values", () => {
    const xs = [0, 1, 2, 3]
    const ys = [5, 5, 5, 5]
    const result = linearRegression(xs, ys)
    expect(result.slope).toBeCloseTo(0)
  })
})

// ---------------------------------------------------------------------------
// Unit tests: medianAbsoluteDeviation
// ---------------------------------------------------------------------------

describe("medianAbsoluteDeviation", () => {
  it("returns 0 for uniform values", () => {
    const { mad } = medianAbsoluteDeviation([5, 5, 5, 5])
    expect(mad).toBe(0)
  })

  it("returns correct median", () => {
    const { median } = medianAbsoluteDeviation([1, 2, 3, 4, 5])
    expect(median).toBe(3)
  })
})

// ---------------------------------------------------------------------------
// Unit tests: filterOutliersByMAD
// ---------------------------------------------------------------------------

describe("filterOutliersByMAD", () => {
  it("keeps all points when no outliers", () => {
    const xs = [0, 1, 2, 3, 4]
    const ys = [10, 11, 12, 13, 14]
    const { filteredXs, filteredYs } = filterOutliersByMAD(xs, ys)
    expect(filteredXs.length).toBe(5)
    expect(filteredYs.length).toBe(5)
  })

  it("removes extreme outliers", () => {
    const xs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
    const ys = [10, 10, 10, 10, 100, 10, 10, 10, 10, 10]
    const { filteredXs } = filterOutliersByMAD(xs, ys)
    expect(filteredXs).not.toContain(4)
  })

  it("skips -1 entries", () => {
    const xs = [0, 1, 2, 3]
    const ys = [10, -1, 10, 10]
    const { filteredXs, filteredYs } = filterOutliersByMAD(xs, ys)
    expect(filteredXs.length).toBe(3)
    expect(filteredYs).not.toContain(-1)
  })
})

// ---------------------------------------------------------------------------
// Unit tests: computeCropWithProfiles
// ---------------------------------------------------------------------------

describe("computeCropWithProfiles", () => {
  it("collects correct first-ink positions for a centered rectangle", () => {
    const w = 400
    const h = 300
    const inkLeft = 100
    const inkTop = 80
    const inkRight = 300
    const inkBottom = 220

    const { profiles } = rectangleWithProfiles(w, h, inkLeft, inkTop, inkRight, inkBottom)

    // Top profile: columns within the rectangle should have first ink at inkTop
    for (let x = inkLeft; x <= inkRight; x++) {
      expect(profiles.top[x]).toBe(inkTop)
    }
    // Columns outside should be -1
    expect(profiles.top[0]).toBe(-1)
    expect(profiles.top[w - 1]).toBe(-1)

    // Left profile: rows within the rectangle should have first ink at inkLeft
    for (let y = inkTop; y <= inkBottom; y++) {
      expect(profiles.left[y]).toBe(inkLeft)
    }
    // Rows outside should be -1
    expect(profiles.left[0]).toBe(-1)
    expect(profiles.left[h - 1]).toBe(-1)
  })

  it("returns crop with correct padding", () => {
    const w = 800
    const h = 1000
    const inkLeft = 250
    const inkTop = 300
    const inkRight = 550
    const inkBottom = 700

    const gray = new Uint8Array(w * h).fill(255)
    for (let y = inkTop; y <= inkBottom; y++) {
      for (let x = inkLeft; x <= inkRight; x++) {
        gray[y * w + x] = 30
      }
    }

    const result = computeCropWithProfiles(gray, w, h)

    // Crop should be tight around ink, with 25px padding
    expect(result.crop.left).toBe(inkLeft - 25)
    expect(result.crop.top).toBe(inkTop - 25)
    expect(result.crop.left + result.crop.width).toBe(inkRight + 25)
    expect(result.crop.top + result.crop.height).toBe(inkBottom + 25)
  })
})

// ---------------------------------------------------------------------------
// Unit tests: computeCrop (wrapper)
// ---------------------------------------------------------------------------

describe("computeCrop", () => {
  it("finds content edges from all four sides", () => {
    const w = 800
    const h = 1000
    const pixels = new Uint8Array(w * h).fill(255)
    const inkLeft = 250
    const inkTop = 300
    const inkRight = 550
    const inkBottom = 700
    for (let y = inkTop; y <= inkBottom; y++) {
      for (let x = inkLeft; x <= inkRight; x++) {
        pixels[y * w + x] = 30
      }
    }

    const result = computeCrop(pixels, w, h)

    expect(result.left).toBe(inkLeft - 25)
    expect(result.top).toBe(inkTop - 25)
    expect(result.left + result.width).toBe(inkRight + 25)
    expect(result.top + result.height).toBe(inkBottom + 25)
  })

  it("returns full frame for uniform white image", () => {
    const w = 400
    const h = 500
    const pixels = new Uint8Array(w * h).fill(255)

    const result = computeCrop(pixels, w, h)

    expect(result.left).toBe(0)
    expect(result.top).toBe(0)
    expect(result.left + result.width).toBe(w)
    expect(result.top + result.height).toBe(h)
  })

  it("clamps padding to image bounds", () => {
    const w = 200
    const h = 200
    const pixels = new Uint8Array(w * h).fill(255)
    for (let y = 0; y < 50; y++) {
      for (let x = 0; x < 50; x++) {
        pixels[y * w + x] = 30
      }
    }

    const result = computeCrop(pixels, w, h)

    expect(result.left).toBe(0) // can't go below 0
    expect(result.top).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// Unit tests: detect-orient.ts
// ---------------------------------------------------------------------------

describe("detectOrientationWithProfiles", () => {
  it("horizontal lines + title at top → 0", () => {
    const w = 400, h = 600
    const buf = horizontalLinesWithTitleAt(w, h, "top")
    const { crop, profiles } = computeCropWithProfiles(buf, w, h)
    expect(detectOrientationWithProfiles(buf, w, h, profiles, crop)).toBe(0)
  })

  it("horizontal lines + title at bottom → 180", () => {
    const w = 400, h = 600
    const buf = horizontalLinesWithTitleAt(w, h, "bottom")
    const { crop, profiles } = computeCropWithProfiles(buf, w, h)
    expect(detectOrientationWithProfiles(buf, w, h, profiles, crop)).toBe(180)
  })

  it("vertical lines + title at left → 90", () => {
    const w = 600, h = 400
    const buf = verticalLinesWithTitleAt(w, h, "left")
    const { crop, profiles } = computeCropWithProfiles(buf, w, h)
    expect(detectOrientationWithProfiles(buf, w, h, profiles, crop)).toBe(90)
  })

  it("vertical lines + title at right → 270", () => {
    const w = 600, h = 400
    const buf = verticalLinesWithTitleAt(w, h, "right")
    const { crop, profiles } = computeCropWithProfiles(buf, w, h)
    expect(detectOrientationWithProfiles(buf, w, h, profiles, crop)).toBe(270)
  })

  it("uniform rectangle (no title signal) → 0 (default)", () => {
    const w = 400, h = 600
    const { gray, profiles } = rectangleWithProfiles(w, h, 50, 30, 350, 350)
    const { crop } = computeCropWithProfiles(gray, w, h)
    expect(detectOrientationWithProfiles(gray, w, h, profiles, crop)).toBe(0)
  })

  it("symmetric horizontal lines → 0 (default)", () => {
    const w = 400, h = 600
    const buf = horizontalLines(w, h)
    const { crop, profiles } = computeCropWithProfiles(buf, w, h)
    expect(detectOrientationWithProfiles(buf, w, h, profiles, crop)).toBe(0)
  })

  it("symmetric vertical lines → 90 (default)", () => {
    const w = 600, h = 400
    const buf = verticalLines(w, h)
    const { crop, profiles } = computeCropWithProfiles(buf, w, h)
    expect(detectOrientationWithProfiles(buf, w, h, profiles, crop)).toBe(90)
  })

  it("many components with weak downward gravity → 180 (score-based)", () => {
    const w = 400, h = 600
    const buf = horizontalLinesWithWeakGravityBlobs(w, h, "bottom")
    const { crop, profiles } = computeCropWithProfiles(buf, w, h)
    expect(detectOrientationWithProfiles(buf, w, h, profiles, crop)).toBe(180)
  })

  it("many components with weak upward gravity → 0 (score-based)", () => {
    const w = 400, h = 600
    const buf = horizontalLinesWithWeakGravityBlobs(w, h, "top")
    const { crop, profiles } = computeCropWithProfiles(buf, w, h)
    expect(detectOrientationWithProfiles(buf, w, h, profiles, crop)).toBe(0)
  })

  it("returns 0 for uniform buffer", () => {
    const w = 200, h = 200
    const buf = uniformBuffer(w, h, 200)
    const { crop, profiles } = computeCropWithProfiles(buf, w, h)
    expect(detectOrientationWithProfiles(buf, w, h, profiles, crop)).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// Unit tests: detect-skew.ts
// ---------------------------------------------------------------------------

describe("detectSkew", () => {
  it("detects 0° from horizontal staff lines", () => {
    const w = 800
    const h = 600
    const gray = horizontalLines(w, h, 40, 2)
    const { profiles } = computeCropWithProfiles(gray, w, h)
    const skew = detectSkew(gray, w, h, profiles)
    expect(Math.abs(skew.angle)).toBeLessThanOrEqual(0.1)
    expect(skew.fromVariance).toBe(true)
  })

  it("detects skew from tilted staff lines (slope down-right)", () => {
    const w = 800
    const h = 600
    const gray = new Uint8Array(w * h).fill(240)

    // Draw tilted staff lines (geometric slope ≈ +0.03 → ~1.7°)
    for (let lineY = 100; lineY < 500; lineY += 40) {
      for (let t = 0; t < 2; t++) {
        for (let x = 0; x < w; x++) {
          const y = Math.round(lineY + t + x * 0.03)
          if (y >= 0 && y < h) {
            gray[y * w + x] = 20
          }
        }
      }
    }

    const { profiles } = computeCropWithProfiles(gray, w, h)
    const skew = detectSkew(gray, w, h, profiles)
    expect(Math.abs(skew.angle)).toBeGreaterThan(1)
    expect(Math.abs(skew.angle)).toBeLessThan(3)
  })

  it("detects skew from tilted staff lines (slope up-right)", () => {
    const w = 800
    const h = 600
    const gray = new Uint8Array(w * h).fill(240)

    // Draw tilted staff lines (geometric slope ≈ -0.03 → ~-1.7°)
    for (let lineY = 100; lineY < 500; lineY += 40) {
      for (let t = 0; t < 2; t++) {
        for (let x = 0; x < w; x++) {
          const y = Math.round(lineY + t - x * 0.03)
          if (y >= 0 && y < h) {
            gray[y * w + x] = 20
          }
        }
      }
    }

    const { profiles } = computeCropWithProfiles(gray, w, h)
    const skew = detectSkew(gray, w, h, profiles)
    expect(Math.abs(skew.angle)).toBeGreaterThan(1)
    expect(Math.abs(skew.angle)).toBeLessThan(3)
  })

  it("finds a tilt that falls between two coarse steps", () => {
    // Half a degree: neither 0° nor 1° looks much better than the other.
    const w = 1600
    const h = 1200
    for (const tilt of [0.4, 0.5, 0.6, -0.5]) {
      const gray = new Uint8Array(w * h).fill(240)
      const slope = Math.tan((tilt * Math.PI) / 180)
      for (let staff = 100; staff < 1100; staff += 120) {
        for (let line = 0; line < 5; line++) {
          for (let x = 100; x < 1500; x++) {
            const y = Math.round(staff + line * 12 + (x - w / 2) * slope)
            gray[y * w + x] = 20
            gray[(y + 1) * w + x] = 20
          }
        }
      }
      const { profiles } = computeCropWithProfiles(gray, w, h)
      const skew = detectSkew(gray, w, h, profiles)
      expect(skew.fromVariance).toBe(true)
      expect(Math.abs(skew.angle - tilt)).toBeLessThanOrEqual(0.1)
    }
  })

  it("does not call the end of its range a tilt", () => {
    // A diagonal band, as in cover art: the sweep keeps climbing towards it.
    const w = 800
    const h = 800
    const gray = new Uint8Array(w * h).fill(240)
    for (let x = 100; x < 700; x++) {
      const middle = Math.round(h / 2 + (x - w / 2) * Math.tan((25 * Math.PI) / 180))
      for (let y = middle - 10; y < middle + 10; y++) gray[y * w + x] = 20
    }
    const { profiles } = computeCropWithProfiles(gray, w, h)
    expect(detectSkew(gray, w, h, profiles).fromVariance).toBe(false)
  })

  it("handles solid rectangle without crashing", () => {
    const w = 400
    const h = 300
    const gray = new Uint8Array(w * h).fill(255)

    // Solid rectangle — no staff lines, uniform content
    for (let x = 50; x < 350; x++) {
      const topY = Math.round(80 + (x - 50) * 0.1)
      for (let y = topY; y < 220; y++) {
        if (y >= 0 && y < h) {
          gray[y * w + x] = 30
        }
      }
    }

    const { profiles } = computeCropWithProfiles(gray, w, h)
    const skew = detectSkew(gray, w, h, profiles)
    // Pathological case — just verify it returns a bounded value
    expect(skew.angle).toBeGreaterThanOrEqual(-15)
    expect(skew.angle).toBeLessThanOrEqual(15)
  })

  it("returns angle within -15..+15 range", () => {
    const w = 800
    const h = 600
    const gray = horizontalLines(w, h, 40, 2)
    const { profiles } = computeCropWithProfiles(gray, w, h)
    const skew = detectSkew(gray, w, h, profiles)
    expect(skew.angle).toBeGreaterThanOrEqual(-15)
    expect(skew.angle).toBeLessThanOrEqual(15)
  })

  it("is robust to outliers", () => {
    const w = 800
    const h = 600
    const gray = horizontalLines(w, h, 40, 2)

    // Add a few random ink blobs way above the content (outliers)
    for (let x = 100; x < 110; x++) {
      gray[5 * w + x] = 30
    }

    const { profiles } = computeCropWithProfiles(gray, w, h)
    const skew = detectSkew(gray, w, h, profiles)
    expect(Math.abs(skew.angle)).toBeLessThanOrEqual(0.5)
  })
})

// ---------------------------------------------------------------------------
// Unit tests: blank page detection (stdev-based)
// ---------------------------------------------------------------------------

describe("blank page detection (stdev-based)", () => {
  it("blank page has very low stdev", async () => {
    const buf = await sharp({
      create: { width: 400, height: 300, channels: 3, background: { r: 250, g: 250, b: 250 } },
    })
      .grayscale()
      .png()
      .toBuffer()

    const stats = await sharp(buf).stats()
    expect(stats.channels[0].stdev).toBeLessThan(5)
  })

  it("content page has high stdev", async () => {
    const raw = horizontalLines(400, 300)
    const buf = await sharp(raw, { raw: { width: 400, height: 300, channels: 1 } })
      .png()
      .toBuffer()

    const stats = await sharp(buf).stats()
    expect(stats.channels[0].stdev).toBeGreaterThan(5)
  })
})

// ---------------------------------------------------------------------------
// Unit tests: detectBleed
// ---------------------------------------------------------------------------

/**
 * Create a buffer with a main content rectangle and an optional bleed
 * strip at the specified edge, separated by a gap.
 */
function bufferWithBleed(
  width: number,
  height: number,
  edge: "left" | "right" | "top" | "bottom" | null,
  opts: { bleedSize?: number; gapSize?: number } = {},
): Uint8Array {
  const buf = new Uint8Array(width * height).fill(240)
  const bleedSize = opts.bleedSize ?? 15
  const gapSize = opts.gapSize ?? 60

  // Main content rectangle (centered, ~60% of each dimension)
  const mainLeft = Math.floor(width * 0.2)
  const mainRight = Math.floor(width * 0.8)
  const mainTop = Math.floor(height * 0.2)
  const mainBottom = Math.floor(height * 0.8)
  for (let y = mainTop; y < mainBottom; y++) {
    for (let x = mainLeft; x < mainRight; x++) {
      // Staff-like horizontal lines
      if (y % 20 < 2) buf[y * width + x] = 20
    }
  }

  if (edge === null) return buf

  // Position bleed strip adjacent to main content, separated by exactly gapSize.
  // This ensures the effective gap equals the intended gapSize.
  // Pattern density (% 25 < 1) gives ~3% per scan line — well below the peak-
  // ink floor that rejects publisher headers, while still triggering the
  // [ink][gap][content] detector.
  if (edge === "left") {
    const bleedRight = mainLeft - gapSize
    const bleedLeft = bleedRight - bleedSize
    for (let y = Math.floor(height * 0.3); y < Math.floor(height * 0.7); y++) {
      for (let x = Math.max(0, bleedLeft); x < bleedRight; x++) {
        if (y % 25 < 1) buf[y * width + x] = 20
      }
    }
  } else if (edge === "right") {
    const bleedLeft = mainRight + gapSize
    const bleedRight = bleedLeft + bleedSize
    for (let y = Math.floor(height * 0.3); y < Math.floor(height * 0.7); y++) {
      for (let x = bleedLeft; x < Math.min(width, bleedRight); x++) {
        if (y % 25 < 1) buf[y * width + x] = 20
      }
    }
  } else if (edge === "top") {
    // A sheet above this one runs off the scan, so its strip starts at row 0.
    const bleedBottom = mainTop - gapSize
    for (let y = 0; y < bleedBottom; y++) {
      for (let x = Math.floor(width * 0.3); x < Math.floor(width * 0.7); x++) {
        if (x % 25 < 1) buf[y * width + x] = 20
      }
    }
  } else if (edge === "bottom") {
    const bleedTop = mainBottom + gapSize
    const bleedBottom = bleedTop + bleedSize
    for (let y = bleedTop; y < Math.min(height, bleedBottom); y++) {
      for (let x = Math.floor(width * 0.3); x < Math.floor(width * 0.7); x++) {
        if (x % 25 < 1) buf[y * width + x] = 20
      }
    }
  }

  return buf
}

/**
 * Variant of bufferWithBleed with configurable content start position.
 */
function bufferWithBleedCustom(
  width: number,
  height: number,
  edge: "left" | "right",
  opts: { bleedSize: number; gapSize: number; contentStart: number },
): Uint8Array {
  const buf = new Uint8Array(width * height).fill(240)
  const mainLeft = Math.floor(width * opts.contentStart)
  const mainRight = Math.floor(width * (1 - opts.contentStart))
  const mainTop = Math.floor(height * 0.2)
  const mainBottom = Math.floor(height * 0.8)
  for (let y = mainTop; y < mainBottom; y++) {
    for (let x = mainLeft; x < mainRight; x++) {
      if (y % 20 < 2) buf[y * width + x] = 20
    }
  }
  if (edge === "left") {
    const bleedRight = mainLeft - opts.gapSize
    const bleedLeft = bleedRight - opts.bleedSize
    for (let y = Math.floor(height * 0.3); y < Math.floor(height * 0.7); y++) {
      for (let x = Math.max(0, bleedLeft); x < bleedRight; x++) {
        if (y % 25 < 1) buf[y * width + x] = 20
      }
    }
  } else {
    const bleedLeft = mainRight + opts.gapSize
    const bleedRight = bleedLeft + opts.bleedSize
    for (let y = Math.floor(height * 0.3); y < Math.floor(height * 0.7); y++) {
      for (let x = bleedLeft; x < Math.min(width, bleedRight); x++) {
        if (y % 25 < 1) buf[y * width + x] = 20
      }
    }
  }
  return buf
}

describe("detectBleed", () => {
  it("returns crop unchanged when no bleed is present", () => {
    const w = 800
    const h = 1000
    const gray = bufferWithBleed(w, h, null)
    const initialCrop = computeCrop(gray, w, h)
    const result = detectBleed(gray, w, h, initialCrop)

    expect(result.bleedDetected).toEqual({ left: false, right: false, top: false, bottom: false })
    expect(result.crop.left).toBeGreaterThanOrEqual(initialCrop.left - 1)
    expect(result.crop.left).toBeLessThanOrEqual(initialCrop.left + 1)
  })

  it("detects and excludes left-edge bleed via crop", () => {
    const w = 800
    const h = 1000
    const gray = bufferWithBleed(w, h, "left")
    const initialCrop = computeCrop(gray, w, h)
    const result = detectBleed(gray, w, h, initialCrop)

    expect(result.bleedDetected.left).toBe(true)
    expect(result.crop.left).toBeGreaterThan(initialCrop.left + 5)
  })

  it("detects and excludes right-edge bleed via crop", () => {
    const w = 800
    const h = 1000
    const gray = bufferWithBleed(w, h, "right")
    const initialCrop = computeCrop(gray, w, h)
    const result = detectBleed(gray, w, h, initialCrop)

    expect(result.bleedDetected.right).toBe(true)
    const initialRight = initialCrop.left + initialCrop.width
    const adjustedRight = result.crop.left + result.crop.width
    expect(adjustedRight).toBeLessThan(initialRight - 5)
  })

  it("detects and excludes top-edge bleed via crop", () => {
    const w = 800
    const h = 1000
    const gray = bufferWithBleed(w, h, "top")
    const initialCrop = computeCrop(gray, w, h)
    const result = detectBleed(gray, w, h, initialCrop)

    expect(result.bleedDetected.top).toBe(true)
    expect(result.crop.top).toBeGreaterThan(initialCrop.top + 5)
  })

  it("detects and excludes bottom-edge bleed via crop", () => {
    const w = 800
    const h = 1000
    const gray = bufferWithBleed(w, h, "bottom")
    const initialCrop = computeCrop(gray, w, h)
    const result = detectBleed(gray, w, h, initialCrop)

    expect(result.bleedDetected.bottom).toBe(true)
    const initialBottom = initialCrop.top + initialCrop.height
    const adjustedBottom = result.crop.top + result.crop.height
    expect(adjustedBottom).toBeLessThan(initialBottom - 5)
  })

  it("does not treat large fragments (>15%) as bleed", () => {
    const w = 2000
    const h = 1000
    const gray = bufferWithBleedCustom(w, h, "left", { bleedSize: 400, gapSize: 120, contentStart: 0.3 })
    const initialCrop = computeCrop(gray, w, h)
    const result = detectBleed(gray, w, h, initialCrop)

    expect(result.bleedDetected.left).toBe(false)
  })

  it("does not treat small gaps as bleed boundaries", () => {
    const w = 800
    const h = 1000
    // Gap of 15 is below MIN_GAP = max(8, floor(800*0.03)) = 24
    const gray = bufferWithBleed(w, h, "left", { gapSize: 15 })
    const initialCrop = computeCrop(gray, w, h)
    const result = detectBleed(gray, w, h, initialCrop)

    expect(result.bleedDetected.left).toBe(false)
    expect(result.zones).toHaveLength(0)
  })

  it("detects dense multi-line edge contamination when the gap to main content is wide", () => {
    // Reproduces the 1st-Flute-page-2 scan-artifact bug from the Loch
    // Lomond set: an adjacent sheet's content (copyright banner + credit
    // line + a sliver of music staff) bleeds onto the left edge of this
    // page in a narrow but densely-stacked strip. The per-column peak
    // ink exceeds MAX_BLEED_PEAK_INK_FRACTION because the columns
    // intersect multiple stacked elements vertically — but the strip is
    // followed by a wide blank gap before the real content begins, which
    // doesn't happen with publisher headers (those gap-out a row or two
    // before the staves). The wide gap unlocks the override.
    const w = 800
    const h = 1000
    const gray = new Uint8Array(w * h).fill(240)

    // Dense contamination strip on the left edge (x = 30..100). Multiple
    // stacked text rows make any single column hit ~80 dark pixels —
    // about 8% of height, double the peak-ink floor (4%).
    for (let y = 30; y < 60; y++) for (let x = 30; x < 100; x++) if (y % 2 === 0) gray[y * w + x] = 20
    for (let y = 120; y < 140; y++) for (let x = 30; x < 100; x++) if (y % 2 === 0) gray[y * w + x] = 20
    for (let y = 200; y < 280; y++) for (let x = 35; x < 95; x++) if (x % 3 === 0) gray[y * w + x] = 20

    // Wide gap (x = 100..200) before main content starts.
    // Main content spans x=200..720, full-width staves at multiple y bands.
    for (let y = 150; y < 900; y++) {
      if (y % 30 < 2) {
        for (let x = 200; x < 720; x++) gray[y * w + x] = 20
      }
    }

    const initialCrop = computeCrop(gray, w, h)
    const result = detectBleed(gray, w, h, initialCrop)
    expect(result.bleedDetected.left).toBe(true)
    expect(result.crop.left).toBeGreaterThan(100)
  })

  it("does not treat a single-line publisher header above a wide gap as top-edge bleed", () => {
    // Reproduces the 3rd-Trombone-2 regression: a single-line page
    // header ("3rd Trombone - 2") at the top with a large blank gap
    // before the music staves matches [ink][wide gap][content] and
    // satisfies the strong-gap override that's meant to catch
    // multi-line edge contamination. The candidate-size-to-gap ratio
    // separates the two — a one-line header is tiny relative to the
    // pre-staff gap, while real edge contamination is multi-line and
    // proportionally substantial.
    const w = 800
    const h = 1000
    const buf = new Uint8Array(w * h).fill(240)

    // Single-line header at the top: ~10 rows tall, ~300 wide (text
    // glyphs make some rows hit ~35 dark pixels — above the 4% width
    // peak-ink limit but the row range itself is small).
    for (let y = 30; y < 40; y++) {
      for (let x = 250; x < 550; x++) {
        if (x % 6 < 3) buf[y * w + x] = 20
      }
    }

    // Big blank gap (rows 40..130), then music staves below.
    for (let sys = 0; sys < 6; sys++) {
      const y0 = 150 + sys * 130
      for (let line = 0; line < 5; line++) {
        const ly = y0 + line * 8
        for (let x = 80; x < w - 80; x++) buf[ly * w + x] = 20
      }
    }

    const initialCrop = computeCrop(buf, w, h)
    const result = detectBleed(buf, w, h, initialCrop)
    expect(result.bleedDetected.top).toBe(false)
    // Top of crop must still include the header (around y=30).
    expect(result.crop.top).toBeLessThan(35)
  })

  /** Music from row 110 down, and a header above it drawn by `ink`. */
  function pageWithHeader(rows: [number, number], cols: [number, number], ink: (x: number) => boolean) {
    const w = 800
    const h = 1131
    const buf = new Uint8Array(w * h).fill(240)
    for (let y = rows[0]; y < rows[1]; y++) {
      for (let x = cols[0]; x < cols[1]; x++) if (ink(x)) buf[y * w + x] = 20
    }
    for (let sys = 0; sys < 6; sys++) {
      for (let line = 0; line < 5; line++) {
        for (let x = 80; x < w - 80; x++) buf[(110 + sys * 150 + line * 8) * w + x] = 20
      }
    }
    return { buf, w, h }
  }

  it("keeps a short part name that is as light as a fragment", () => {
    // "Flute" on an A4 sheet scanned on A3 glass: 9 rows high, 25 px wide, 16
    // dark pixels in a row, 51 rows of white under it (2026-12-23).
    const { buf, w, h } = pageWithHeader([50, 59], [174, 199], (x) => x % 3 !== 0)
    const result = detectBleed(buf, w, h, computeCrop(buf, w, h))
    expect(result.bleedDetected.top).toBe(false)
    expect(result.crop.top).toBeLessThan(50)
  })

  it("keeps a header of several lines above a wide gap", () => {
    // Part name, title and credits in one block, then white: as high and as
    // dense as the strips the wide-gap rule is for.
    const { buf, w, h } = pageWithHeader([10, 39], [153, 644], (x) => x % 5 === 0)
    const result = detectBleed(buf, w, h, computeCrop(buf, w, h))
    expect(result.bleedDetected.top).toBe(false)
    expect(result.crop.top).toBeLessThan(10)
  })

  it("trims a strip that runs off the top of the scan, and a speck", () => {
    for (const rows of [[0, 40], [60, 62]] as Array<[number, number]>) {
      const { buf, w, h } = pageWithHeader(rows, [174, 199], (x) => x % 3 !== 0)
      const result = detectBleed(buf, w, h, computeCrop(buf, w, h))
      expect(result.bleedDetected.top).toBe(true)
      expect(result.crop.top).toBeGreaterThan(rows[1])
    }
  })

  describe("findCutHeader", () => {
    const png = ({ buf, w, h }: { buf: Uint8Array; w: number; h: number }) =>
      sharp(buf, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer()
    const flute = () => png(pageWithHeader([50, 59], [174, 199], (x) => x % 3 !== 0))
    const stored = { left: 55, top: 85, width: 690, height: 850 }

    it("finds the part name above the crop a page was stored with", async () => {
      expect(await findCutHeader(await flute(), stored)).toMatchObject({
        from: 50,
        to: 58,
        crop: { top: 25 },
        storedSize: { width: 690, height: 850 },
      })
    })

    it("finds nothing when the stored page has the header, or only lost white paper", async () => {
      expect(await findCutHeader(await flute(), { ...stored, top: 30 })).toBeNull()
      const noHeader = await png(pageWithHeader([0, 0], [0, 0], () => false))
      expect(await findCutHeader(noHeader, { ...stored, top: 100 })).toBeNull()
    })

    it("does not call print a cut header when the stored crop runs through it", async () => {
      expect(await findCutHeader(await flute(), { ...stored, top: 57 })).toBeNull()
    })
  })

  it("does not treat a multi-band publisher header as top-edge bleed", () => {
    // Reproduces the side-30 stacked-voice bug: a real publisher header
    // at the top of a page (instrument label + bold title + subtitle)
    // followed by white space and then music staves matches the bleed
    // pattern [ink][gap][content] but must not be trimmed. detectBleed
    // distinguishes by counting internal gaps absorbed into the "ink"
    // zone — real bleed has 0, a multi-band header has 2+.
    const w = 800
    const h = 1100
    const buf = new Uint8Array(w * h).fill(240)

    // 3-line header: instrument label + title + subtitle, with small
    // (sub-MIN_GAP) white rows between them so the bleed scanner
    // would naively merge them into one ink zone.
    for (let y = 30; y < 40; y++) for (let x = 100; x < 250; x++) buf[y * w + x] = 20  // label
    // 5-row gap (rows 40..44)
    for (let y = 45; y < 60; y++) for (let x = 200; x < 600; x++) buf[y * w + x] = 20  // bold title
    // 5-row gap
    for (let y = 65; y < 75; y++) for (let x = 250; x < 550; x++) buf[y * w + x] = 20  // subtitle

    // Big inter-section gap (rows 75..200) before the music staves.
    // Music staves below: 4 systems of 5 lines each.
    for (let sys = 0; sys < 4; sys++) {
      const y0 = 220 + sys * 200
      for (let line = 0; line < 5; line++) {
        const ly = y0 + line * 8
        for (let x = 80; x < w - 80; x++) buf[ly * w + x] = 20
      }
    }

    const initialCrop = computeCrop(buf, w, h)
    const result = detectBleed(buf, w, h, initialCrop)

    expect(result.bleedDetected.top).toBe(false)
    // Top of crop must still include the header (around y=30 with crop padding).
    expect(result.crop.top).toBeLessThan(40)
  })
})

// ---------------------------------------------------------------------------
// Unit tests: trimShadowEdges
// ---------------------------------------------------------------------------

/**
 * Build a buffer with content (a centered dark rectangle) plus optional
 * shadow bands inside the supplied crop's padding zone.
 *
 * The crop returned is the existing-pipeline shape: content rectangle
 * inflated by `cropPad` on each side. `shadowBands` lets the test add a
 * gray band on each requested edge between the crop edge and content.
 */
function bufferWithShadowBands(
  width: number,
  height: number,
  contentLeft: number,
  contentTop: number,
  contentRight: number,
  contentBottom: number,
  cropPad: number,
  shadowBands: { edge: "left" | "right" | "top" | "bottom"; bandWidth: number }[],
  shadowValue = 230,
): { gray: Uint8Array; crop: CropBox } {
  const gray = new Uint8Array(width * height).fill(255)
  for (let y = contentTop; y <= contentBottom; y++) {
    for (let x = contentLeft; x <= contentRight; x++) {
      gray[y * width + x] = 30
    }
  }
  for (const { edge, bandWidth } of shadowBands) {
    if (edge === "left") {
      const x0 = contentLeft - cropPad
      const x1 = x0 + bandWidth
      for (let y = contentTop - cropPad; y <= contentBottom + cropPad; y++) {
        for (let x = x0; x < x1; x++) {
          if (x >= 0 && x < width && y >= 0 && y < height) gray[y * width + x] = shadowValue
        }
      }
    } else if (edge === "right") {
      const x1 = contentRight + cropPad + 1
      const x0 = x1 - bandWidth
      for (let y = contentTop - cropPad; y <= contentBottom + cropPad; y++) {
        for (let x = x0; x < x1; x++) {
          if (x >= 0 && x < width && y >= 0 && y < height) gray[y * width + x] = shadowValue
        }
      }
    } else if (edge === "top") {
      const y0 = contentTop - cropPad
      const y1 = y0 + bandWidth
      for (let y = y0; y < y1; y++) {
        for (let x = contentLeft - cropPad; x <= contentRight + cropPad; x++) {
          if (x >= 0 && x < width && y >= 0 && y < height) gray[y * width + x] = shadowValue
        }
      }
    } else {
      const y1 = contentBottom + cropPad + 1
      const y0 = y1 - bandWidth
      for (let y = y0; y < y1; y++) {
        for (let x = contentLeft - cropPad; x <= contentRight + cropPad; x++) {
          if (x >= 0 && x < width && y >= 0 && y < height) gray[y * width + x] = shadowValue
        }
      }
    }
  }
  const crop: CropBox = {
    left: Math.max(0, contentLeft - cropPad),
    top: Math.max(0, contentTop - cropPad),
    width: Math.min(width, contentRight + cropPad + 1) - Math.max(0, contentLeft - cropPad),
    height: Math.min(height, contentBottom + cropPad + 1) - Math.max(0, contentTop - cropPad),
  }
  return { gray, crop }
}

describe("trimShadowEdges", () => {
  it("leaves crop unchanged when all edges are white margin", () => {
    const w = 800, h = 600
    const { gray, crop } = bufferWithShadowBands(w, h, 200, 150, 600, 450, 25, [])
    const trimmed = trimShadowEdges(gray, w, h, crop)
    expect(trimmed.left).toBe(crop.left)
    expect(trimmed.top).toBe(crop.top)
    expect(trimmed.width).toBe(crop.width)
    expect(trimmed.height).toBe(crop.height)
  })

  it("trims a shadow band on the right edge to the white→shadow boundary", () => {
    const w = 800, h = 600
    // Right padding zone of 25 with a 20-wide shadow band against content.
    // Layout (cropped right edge): [5px white][20px shadow][content]
    const { gray, crop } = bufferWithShadowBands(
      w, h, 200, 150, 600, 450, 25,
      [{ edge: "right", bandWidth: 20 }],
    )
    const trimmed = trimShadowEdges(gray, w, h, crop)
    const oldRight = crop.left + crop.width
    const newRight = trimmed.left + trimmed.width
    expect(newRight).toBeLessThan(oldRight)
    // Content ends at col 600 (inclusive); 5 cols of white (601-605) precede the
    // 20-col shadow band. Trim should snap exclusive-right to the white boundary,
    // i.e., 606 (cols 0..605 kept, 606..625 dropped).
    expect(newRight).toBeGreaterThanOrEqual(601)
    expect(newRight).toBeLessThanOrEqual(606)
  })

  it("trims shadow on bottom edge", () => {
    const w = 800, h = 600
    const { gray, crop } = bufferWithShadowBands(
      w, h, 200, 150, 600, 450, 25,
      [{ edge: "bottom", bandWidth: 20 }],
    )
    const trimmed = trimShadowEdges(gray, w, h, crop)
    const newBottom = trimmed.top + trimmed.height
    const oldBottom = crop.top + crop.height
    expect(newBottom).toBeLessThan(oldBottom)
    expect(newBottom).toBeGreaterThanOrEqual(451)
    expect(newBottom).toBeLessThanOrEqual(456)
  })

  it("trims independently on multiple edges", () => {
    const w = 800, h = 600
    const { gray, crop } = bufferWithShadowBands(
      w, h, 200, 150, 600, 450, 25,
      [
        { edge: "right", bandWidth: 25 },
        { edge: "bottom", bandWidth: 25 },
      ],
    )
    const trimmed = trimShadowEdges(gray, w, h, crop)
    expect(trimmed.left + trimmed.width).toBeLessThan(crop.left + crop.width)
    expect(trimmed.top + trimmed.height).toBeLessThan(crop.top + crop.height)
    // Top/left still on white, untouched.
    expect(trimmed.left).toBe(crop.left)
    expect(trimmed.top).toBe(crop.top)
  })

  it("does not eat into content when shadow extends to the content edge", () => {
    const w = 800, h = 600
    const { gray, crop } = bufferWithShadowBands(
      w, h, 200, 150, 600, 450, 25,
      [{ edge: "right", bandWidth: 25 }],
    )
    const trimmed = trimShadowEdges(gray, w, h, crop)
    const newRight = trimmed.left + trimmed.width
    // Content right is 600 (inclusive). New right (exclusive) must keep
    // content inside — i.e., > 600.
    expect(newRight).toBeGreaterThan(600)
  })

  it("walks past a thin white edge and through shadow to content", () => {
    // Topology: [content][shadow][thin white][image edge] — like the bottom
    // of a cover scan where the page ends short of the scan boundary, then
    // sits in shadow before clean white surface at the very bottom.
    const w = 200, h = 1000
    const gray = new Uint8Array(w * h).fill(255)
    // Content rows 0..799.
    for (let y = 0; y < 800; y++) {
      for (let x = 0; x < w; x++) gray[y * w + x] = 30
    }
    // Shadow band rows 810..969 (160 rows of mid-gray).
    for (let y = 810; y < 970; y++) {
      for (let x = 0; x < w; x++) gray[y * w + x] = 230
    }
    // Rows 970..999 stay at 255 (clean white margin at the very edge).
    const crop: CropBox = { left: 0, top: 0, width: w, height: h }
    const trimmed = trimShadowEdges(gray, w, h, crop)
    const newBottom = trimmed.top + trimmed.height
    // Should pull bottom up past both the white margin and shadow band,
    // landing just past content (~800) plus the safety buffer.
    expect(newBottom).toBeGreaterThanOrEqual(800)
    expect(newBottom).toBeLessThanOrEqual(810)
  })

  it("trims a thin spine strip on the left edge through a small white gap", () => {
    // Topology: [white margin][STRIP ink][white gap][CONTENT].
    // Models the booklet-spine artifact on the festtog cover scan.
    const w = 1000, h = 600
    const gray = new Uint8Array(w * h).fill(255)
    // Spine strip: cols 5..40 (heavy ink across the full height).
    for (let y = 0; y < h; y++) {
      for (let x = 5; x < 40; x++) gray[y * w + x] = 30
    }
    // Cols 40..49 stay white (10-col gap).
    // Main content: cols 50..900 (sparse ink mimicking text/photos).
    for (let y = 50; y < h - 50; y++) {
      for (let x = 50; x < 900; x++) {
        if ((x + y) % 3 === 0) gray[y * w + x] = 30
      }
    }
    const crop: CropBox = { left: 0, top: 0, width: w, height: h }
    const trimmed = trimShadowEdges(gray, w, h, crop)
    // Should snap past the spine to the post-gap content (~col 50).
    expect(trimmed.left).toBeGreaterThanOrEqual(50)
    expect(trimmed.left).toBeLessThanOrEqual(60)
  })

  it("trims a spine strip when there is no leading white margin", () => {
    // Topology starting at the very edge: [STRIP ink][white gap][CONTENT].
    const w = 1000, h = 600
    const gray = new Uint8Array(w * h).fill(255)
    // Spine right at the edge: cols 0..30.
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < 30; x++) gray[y * w + x] = 30
    }
    // Cols 30..39 white gap, content cols 40..900.
    for (let y = 50; y < h - 50; y++) {
      for (let x = 40; x < 900; x++) {
        if ((x + y) % 3 === 0) gray[y * w + x] = 30
      }
    }
    const crop: CropBox = { left: 0, top: 0, width: w, height: h }
    const trimmed = trimShadowEdges(gray, w, h, crop)
    expect(trimmed.left).toBeGreaterThanOrEqual(40)
    expect(trimmed.left).toBeLessThanOrEqual(50)
  })

  it("does NOT treat real content as a strip when the gap is too small", () => {
    // Topology: [white][CONTENT][1-col tiny noise gap][CONTENT].
    // The 1-col gap is below MIN_WHITE_AFTER_STRIP so we must NOT trim.
    const w = 1000, h = 600
    const gray = new Uint8Array(w * h).fill(255)
    // Content cols 50..900 with a single sparse column at col 80 (anti-strip).
    for (let y = 50; y < h - 50; y++) {
      for (let x = 50; x < 900; x++) {
        // Leave col 80 white as the "gap" — only 1 col wide.
        if (x === 80) continue
        if ((x + y) % 3 === 0) gray[y * w + x] = 30
      }
    }
    const crop: CropBox = { left: 0, top: 0, width: w, height: h }
    const trimmed = trimShadowEdges(gray, w, h, crop)
    // Walker should bail (no shadow, no qualifying strip pattern).
    expect(trimmed.left).toBe(crop.left)
  })

  it("does NOT treat a wide content band as a strip", () => {
    // Topology: [content >> MAX_STRIP_FRACTION][white gap][content].
    // First content band is too wide to be a spine, so we must not trim.
    const w = 1000, h = 600
    const gray = new Uint8Array(w * h).fill(255)
    // First "band" cols 0..200 (20% of width — exceeds 12% strip cap).
    for (let y = 50; y < h - 50; y++) {
      for (let x = 0; x < 200; x++) {
        if ((x + y) % 3 === 0) gray[y * w + x] = 30
      }
    }
    // White gap cols 200..220, then content cols 220..900.
    for (let y = 50; y < h - 50; y++) {
      for (let x = 220; x < 900; x++) {
        if ((x + y) % 3 === 0) gray[y * w + x] = 30
      }
    }
    const crop: CropBox = { left: 0, top: 0, width: w, height: h }
    const trimmed = trimShadowEdges(gray, w, h, crop)
    expect(trimmed.left).toBe(crop.left)
  })

  it("trims a strip on the top edge", () => {
    // Topology vertically: [STRIP ink rows][white gap][content].
    const w = 600, h = 1000
    const gray = new Uint8Array(w * h).fill(255)
    // Strip rows 0..30 (3% of height — well within 12% cap).
    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < w; x++) gray[y * w + x] = 30
    }
    // Rows 30..39 white gap, content rows 40..900.
    for (let y = 40; y < 900; y++) {
      for (let x = 50; x < w - 50; x++) {
        if ((x + y) % 3 === 0) gray[y * w + x] = 30
      }
    }
    const crop: CropBox = { left: 0, top: 0, width: w, height: h }
    const trimmed = trimShadowEdges(gray, w, h, crop)
    expect(trimmed.top).toBeGreaterThanOrEqual(40)
    expect(trimmed.top).toBeLessThanOrEqual(50)
  })

  it("does not snap past a thin sensor-edge gradient to content", () => {
    // Topology: [thin gradient: 5 rows of mean ~240][white margin: 20 rows]
    //          [text band: 17 rows][gap][text band][gap][music].
    // Models the real festtog Flute slice: scanner falloff at the very top
    // creates a few rows of off-white that would have been classified as
    // SHADOW under the old threshold, causing the trim to snap past the
    // actual white margin to the title text. With the contiguous-run
    // requirement, 5 shadow rows are not enough — the trim must leave the
    // margin alone.
    const w = 800, h = 400
    const gray = new Uint8Array(w * h).fill(255)
    // Edge gradient: rows 0..4 with mean ~240 (no ink). Just a darker tone.
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < w; x++) gray[y * w + x] = 240
    }
    // Rows 5..23: pure white margin.
    // Rows 24..40: title text band (centered, 17 rows of CONTENT).
    for (let y = 24; y <= 40; y++) {
      for (let x = 200; x < 600; x++) {
        if ((x + y) % 2 === 0) gray[y * w + x] = 30
      }
    }
    // Rows 41..42: white gap.
    // Rows 43..51: subtitle band (9 rows).
    for (let y = 43; y <= 51; y++) {
      for (let x = 250; x < 550; x++) {
        if ((x + y) % 2 === 0) gray[y * w + x] = 30
      }
    }
    // Rows 52..57: gap. Rows 58+: simulated music (alternating staff/gap).
    for (let y = 58; y < h; y++) {
      if ((y - 58) % 6 < 2) {
        for (let x = 80; x < w - 80; x++) gray[y * w + x] = 30
      }
    }
    const crop: CropBox = { left: 0, top: 0, width: w, height: h }
    const trimmed = trimShadowEdges(gray, w, h, crop)
    // Top should NOT be trimmed past the title — keep the white margin.
    expect(trimmed.top).toBe(0)
  })

  it("does not trim when shadow extends past the per-edge cap", () => {
    // Shadow occupies > 30% of the right side; cap should bail rather than
    // walk arbitrarily far.
    const w = 1000, h = 200
    const gray = new Uint8Array(w * h).fill(255)
    // Tiny content at the left.
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < 50; x++) gray[y * w + x] = 30
    }
    // Shadow over cols 600..999 (40% of width).
    for (let y = 0; y < h; y++) {
      for (let x = 600; x < w; x++) gray[y * w + x] = 230
    }
    const crop: CropBox = { left: 0, top: 0, width: w, height: h }
    const trimmed = trimShadowEdges(gray, w, h, crop)
    // No content reachable within 30% from the right → no trim.
    expect(trimmed.left + trimmed.width).toBe(crop.left + crop.width)
  })

  it("does NOT treat a sparse text header as a spine strip", () => {
    // Topology: [white margin][sparse text band][large white gap][music body
    // with no internal white gaps]. Models the top of a real sheet music
    // page: the instrument label ("Baritone 9: - 2") sits ~7% of ink density,
    // separated from the music staves by a generous white margin. Real
    // binding/spine strips are dense ink bands (≈100% density across the
    // strip width); the header text is sparse and must NOT trigger the
    // strip-snap that would crop the page header out of the result.
    const w = 800, h = 1132
    const gray = new Uint8Array(w * h).fill(255)

    // Sparse header text (~7% ink) at rows 50..58.
    for (let y = 50; y < 59; y++) {
      for (let x = 300; x < 500; x++) {
        if ((x + y) % 4 === 0) gray[y * w + x] = 30
      }
    }
    // White gap rows 59..119.
    // Dense music body rows 120..900 — every row has ink (no internal white
    // gaps within the music) so the post-strip phase-4 walker can't bail.
    for (let y = 120; y < 900; y++) {
      for (let x = 50; x < 700; x++) {
        if ((x + y * 3) % 5 === 0) gray[y * w + x] = 30
      }
      if ((y - 120) % 8 === 0) {
        for (let x = 50; x < 700; x++) gray[y * w + x] = 30
      }
    }

    const crop: CropBox = { left: 50, top: 30, width: 700, height: 1000 }
    const trimmed = trimShadowEdges(gray, w, h, crop)
    // Header must be preserved — top must not snap past it.
    expect(trimmed.top).toBe(crop.top)
  })

  it("does NOT treat a multi-band header as a spine strip", () => {
    // Topology: [white margin][multi-line header band: instrument label +
    // bold title + subtitle + credits, ~38 rows total][white gap ~12 rows]
    // [music body where individual rows hover just over the content
    // threshold]. Models the festtog Flute slice: one row of the bold
    // title clears MIN_STRIP_INK_DENSITY (peak ~0.36) but the band as a
    // whole averages ~0.16 ink because most of its rows are sparse text
    // or inter-line gaps, so it must not be classified as a binding strip.
    const w = 800, h = 1000
    const gray = new Uint8Array(w * h).fill(255)

    // Header band y=37..74. Mix of bold title rows (high ink) and sparse
    // text rows (low ink) without a single fully-white row inside.
    for (let y = 37; y <= 74; y++) {
      const dense = y >= 45 && y <= 55 // bold title band
      const step = dense ? 2 : 6
      const xStart = dense ? 100 : 200
      const xEnd = dense ? 700 : 600
      for (let x = xStart; x < xEnd; x++) {
        if ((x + y) % step === 0) gray[y * w + x] = 30
      }
    }

    // White gap y=75..86 (12 rows).
    // Music body y=87.. with rows that hover JUST over the content
    // threshold (~3% ink) for many consecutive rows. Without an avg-ink
    // check on the strip itself, the phase-4 confirmation never bails.
    for (let y = 87; y < h; y++) {
      for (let x = 60; x < 740; x += 30) gray[y * w + x] = 30
    }

    const crop: CropBox = { left: 0, top: 0, width: w, height: h }
    const trimmed = trimShadowEdges(gray, w, h, crop)
    expect(trimmed.top).toBe(crop.top)
  })
})

// ---------------------------------------------------------------------------
// Integration tests (require example files)
// ---------------------------------------------------------------------------

const cleanFixturesDir = privateFixtures(join(import.meta.dirname, "fixtures"))
const fixturesDir = privateFixtures(join(import.meta.dirname, "../ocr/fixtures"))
const singlePagePdf = join(fixturesDir, "single-page.pdf")
const tiltedChristmasJoy = join(cleanFixturesDir, "tilted-christmas-joy.png")
const bleedFixture1 = join(cleanFixturesDir, "parts-of-another-page-1.png")
const bleedFixture2 = join(cleanFixturesDir, "parts-of-another-page-2.png")
const baritoneFixture = join(cleanFixturesDir, "raw-baritone-jingle-bells.png")

describe("clean() integration", () => {
  it.skipIf(!hasFixtures(tiltedChristmasJoy))("crops tilted scan without orientation logic", async () => {
    const result = await clean(tiltedChristmasJoy)
    console.log("tilted-christmas-joy analysis:", JSON.stringify(result.analysis, null, 2))

    // Clean stage does not handle orientation — orient stage owns that
    expect(result.analysis.isBlank).toBe(false)
    expect(result.analysis.crop.width).toBeGreaterThan(0)
    expect(result.analysis.crop.height).toBeGreaterThan(0)
  }, 30_000)

  it.skipIf(!hasFixtures(bleedFixture1))("removes left-edge bleed from adjacent page scan", async () => {
    const bleedFixture = bleedFixture1
    const result = await clean(bleedFixture)
    const originalMeta = await sharp(bleedFixture).metadata()
    const cleanedMeta = await sharp(result.outputBuffer).metadata()

    console.log("bleed fixture analysis:", JSON.stringify(result.analysis, null, 2))
    console.log("original:", originalMeta.width, "x", originalMeta.height)
    console.log("cleaned:", cleanedMeta.width, "x", cleanedMeta.height)

    expect(result.analysis.isBlank).toBe(false)

    // The cleaned image should be narrower than the original
    // because the left-edge bleed was cropped out
    expect(cleanedMeta.width).toBeLessThan(originalMeta.width ?? 0)

  }, 30_000)

  it.skipIf(!hasFixtures(bleedFixture2))("removes right-edge bleed from rotated adjacent page scan", async () => {
    const bleedFixture = bleedFixture2
    const result = await clean(bleedFixture)
    const originalMeta = await sharp(bleedFixture).metadata()
    const cleanedMeta = await sharp(result.outputBuffer).metadata()

    console.log("bleed fixture 2 analysis:", JSON.stringify(result.analysis, null, 2))
    console.log("original:", originalMeta.width, "x", originalMeta.height)
    console.log("cleaned:", cleanedMeta.width, "x", cleanedMeta.height)

    expect(result.analysis.isBlank).toBe(false)

    // The cleaned image should be narrower than the original
    // because the right-edge bleed (adjacent page fragment) was cropped out
    expect(cleanedMeta.width).toBeLessThan(originalMeta.width ?? 0)

  }, 30_000)

  it.skipIf(!hasFixtures(singlePagePdf))("single-page PDF passes through without degradation", async () => {
    const pages = await splitPdf(singlePagePdf)
    expect(pages.length).toBeGreaterThan(0)

    const originalMeta = await sharp(pages[0]).metadata()
    const result = await clean(pages[0])
    const cleanedMeta = await sharp(result.outputBuffer).metadata()

    const originalArea =
      (originalMeta.width ?? 0) * (originalMeta.height ?? 0)
    const cleanedArea =
      (cleanedMeta.width ?? 0) * (cleanedMeta.height ?? 0)

    if (originalArea > 0) {
      expect(cleanedArea).toBeGreaterThan(originalArea * 0.8)
    }
  }, 30_000)

  it.skipIf(!hasFixtures(baritoneFixture))("preserves the page header on a real Baritone scan", async () => {
    // Real-scan regression. The instrument-label header ("Baritone 9: - 2")
    // sits in the top ~8% of the page, separated from the music by a wide
    // white margin. The strip-detection logic in trimShadowEdges has eaten
    // similar headers when the post-gap content (music staves) had no
    // internal white gaps to short-circuit the confirmation walk. The
    // cleaned image's top edge MUST land above the music — i.e., the first
    // content row in the cleaned output should be the sparse header, not
    // a high-density staff line.
    const result = await clean(baritoneFixture)
    expect(result.analysis.isBlank).toBe(false)

    const { data, info } = await sharp(result.outputBuffer)
      .grayscale()
      .toColourspace("b-w")
      .raw()
      .toBuffer({ resolveWithObject: true })
    const gray = new Uint8Array(data.buffer, data.byteOffset, data.length)
    const w = info.width
    const h = info.height

    // Find the first row with any ink (>= 0.5% dark pixels). It should be
    // a sparse text row (the header), not a dense staff/note row. A dense
    // row indicates the header was trimmed away and the cleaned image now
    // starts at the music staves.
    let firstInkRow = -1
    let firstInkDensity = 0
    for (let y = 0; y < h; y++) {
      let dark = 0
      for (let x = 0; x < w; x++) {
        if (gray[y * w + x] < 200) dark++
      }
      const density = dark / w
      if (density >= 0.005) {
        firstInkRow = y
        firstInkDensity = density
        break
      }
    }

    expect(firstInkRow).toBeGreaterThanOrEqual(0)
    // The header has < 10% ink density across the row. A staff line / dense
    // music row pushes well above 0.20. If we land on a dense row first,
    // the header was cropped out.
    expect(firstInkDensity).toBeLessThan(0.20)
  }, 30_000)
})
