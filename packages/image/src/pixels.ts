/**
 * Raw pixel utilities for image analysis.
 * All functions operate on single-channel grayscale Uint8Array buffers.
 */

/**
 * Fraction of "ink" pixels (brightness below threshold).
 * Returns 0..1 where 1 = all ink.
 */
export function inkDensity(
  gray: Uint8Array,
  width: number,
  top: number,
  left: number,
  regionWidth: number,
  regionHeight: number,
  threshold = 128,
): number {
  let inkCount = 0
  const total = regionWidth * regionHeight
  if (total === 0) return 0
  for (let y = top; y < top + regionHeight; y++) {
    const offset = y * width
    for (let x = left; x < left + regionWidth; x++) {
      if (gray[offset + x] < threshold) {
        inkCount++
      }
    }
  }
  return inkCount / total
}

/**
 * Sobel edge energy computed separately for horizontal and vertical directions.
 * Returns { horizontal, vertical } sums of gradient magnitudes.
 */
export function sobelEnergy(
  gray: Uint8Array,
  width: number,
  height: number,
): { horizontal: number; vertical: number } {
  let horizontal = 0
  let vertical = 0

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const tl = gray[(y - 1) * width + (x - 1)]
      const tc = gray[(y - 1) * width + x]
      const tr = gray[(y - 1) * width + (x + 1)]
      const ml = gray[y * width + (x - 1)]
      const mr = gray[y * width + (x + 1)]
      const bl = gray[(y + 1) * width + (x - 1)]
      const bc = gray[(y + 1) * width + x]
      const br = gray[(y + 1) * width + (x + 1)]

      // Gx detects vertical edges (changes along x-axis)
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br
      // Gy detects horizontal edges (changes along y-axis)
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br

      vertical += Math.abs(gx)
      horizontal += Math.abs(gy)
    }
  }

  return { horizontal, vertical }
}

/**
 * Projection profile: sum of ink pixels per row after rotating by `angleDeg`.
 * Instead of actually rotating, we sample along rotated scan lines.
 * Returns the array of row sums.
 */
export function projectionProfile(
  gray: Uint8Array,
  width: number,
  height: number,
  angleDeg: number,
  threshold = 128,
): number[] {
  const angleRad = (angleDeg * Math.PI) / 180
  const cos = Math.cos(angleRad)
  const sin = Math.sin(angleRad)
  const cx = width / 2
  const cy = height / 2

  // Project each pixel onto the rotated y-axis and bin by row
  const profile = new Float64Array(height)

  for (let y = 0; y < height; y++) {
    const offset = y * width
    for (let x = 0; x < width; x++) {
      if (gray[offset + x] < threshold) {
        // Rotated y-coordinate determines which row bin
        const ry = -sin * (x - cx) + cos * (y - cy) + cy
        const bin = Math.round(ry)
        if (bin >= 0 && bin < height) {
          profile[bin]++
        }
      }
    }
  }

  return Array.from(profile)
}

/** Variance of a number array. */
export function variance(values: number[]): number {
  if (values.length === 0) return 0
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  return (
    values.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) /
    values.length
  )
}

/**
 * Ordinary least squares linear regression on (x, y) pairs.
 * Skips points where y === -1 (no data).
 */
export function linearRegression(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
): { slope: number; intercept: number; rSquared: number } {
  let sumX = 0
  let sumY = 0
  let sumXX = 0
  let sumXY = 0
  let sumYY = 0
  let n = 0

  for (let i = 0; i < xs.length; i++) {
    if (ys[i] === -1) continue
    const x = xs[i]
    const y = ys[i]
    sumX += x
    sumY += y
    sumXX += x * x
    sumXY += x * y
    sumYY += y * y
    n++
  }

  if (n < 2) return { slope: 0, intercept: 0, rSquared: 0 }

  const denom = n * sumXX - sumX * sumX
  if (denom === 0) return { slope: 0, intercept: sumY / n, rSquared: 0 }

  const slope = (n * sumXY - sumX * sumY) / denom
  const intercept = (sumY - slope * sumX) / n

  // R² = 1 - SS_res / SS_tot
  const meanY = sumY / n
  const ssTot = sumYY - n * meanY * meanY
  // All y values identical — no variation to explain, so regression is degenerate
  if (ssTot === 0) return { slope: 0, intercept: meanY, rSquared: 0 }

  const ssRes = sumYY - 2 * slope * sumXY - 2 * intercept * sumY + slope * slope * sumXX + 2 * slope * intercept * sumX + n * intercept * intercept
  const rSquared = Math.max(0, 1 - ssRes / ssTot)

  return { slope, intercept, rSquared }
}

/**
 * Median absolute deviation — a robust measure of dispersion.
 */
export function medianAbsoluteDeviation(values: number[]): { median: number; mad: number } {
  if (values.length === 0) return { median: 0, mad: 0 }

  const sorted = values.slice().sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]

  const deviations = sorted.map((v) => Math.abs(v - median))
  deviations.sort((a, b) => a - b)
  const mad = deviations[Math.floor(deviations.length / 2)]

  return { median, mad }
}

/**
 * Detect text/glyph orientation via connected-component gravity.
 *
 * Labels connected ink components, filters for text-sized ones, and
 * measures the average vertical (or horizontal) center-of-mass offset
 * from each component's bounding-box center.
 *
 * Returns positive offset when glyphs are upside-down (or right-rotated),
 * negative when upright (or left-rotated). The `nComps` count lets the
 * caller decide whether the signal is trustworthy.
 *
 * @param axis "vertical" for 0/180 disambiguation, "horizontal" for 90/270
 */
export function textGravity(
  gray: Uint8Array,
  width: number,
  height: number,
  axis: "vertical" | "horizontal",
  threshold = 180,
): { nComps: number; meanOffset: number } {
  const n = width * height
  const parent = new Int32Array(n)
  const rank = new Uint8Array(n)
  for (let i = 0; i < n; i++) parent[i] = i

  function find(x: number): number {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  function union(a: number, b: number): void {
    const ra = find(a), rb = find(b)
    if (ra === rb) return
    if (rank[ra] < rank[rb]) parent[ra] = rb
    else if (rank[ra] > rank[rb]) parent[rb] = ra
    else { parent[rb] = ra; rank[ra]++ }
  }

  // 4-connected labeling
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x
      if (gray[idx] >= threshold) continue
      if (x + 1 < width && gray[idx + 1] < threshold) union(idx, idx + 1)
      if (y + 1 < height && gray[idx + width] < threshold) union(idx, idx + width)
    }
  }

  // Collect bounding boxes and coordinate sums
  const bboxes = new Map<number, {
    minX: number; maxX: number; minY: number; maxY: number
    count: number; sum: number
  }>()
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x
      if (gray[idx] >= threshold) continue
      const root = find(idx)
      let b = bboxes.get(root)
      if (!b) {
        b = { minX: x, maxX: x, minY: y, maxY: y, count: 0, sum: 0 }
        bboxes.set(root, b)
      }
      if (x < b.minX) b.minX = x
      if (x > b.maxX) b.maxX = x
      if (y < b.minY) b.minY = y
      if (y > b.maxY) b.maxY = y
      b.count++
      b.sum += axis === "vertical" ? y : x
    }
  }

  // Filter text-sized components and aggregate gravity offset
  let totalOffset = 0
  let nComps = 0
  for (const b of bboxes.values()) {
    const w = b.maxX - b.minX + 1
    const h = b.maxY - b.minY + 1
    // At ~800px analysis width: characters are roughly 4-35px tall, 3-45px wide
    if (h < 4 || h > 35 || w < 3 || w > 45) continue
    if (b.count < 8) continue
    const aspect = w / h
    if (aspect < 0.15 || aspect > 6) continue

    const dim = axis === "vertical" ? h : w
    const lo = axis === "vertical" ? b.minY : b.minX
    const hi = axis === "vertical" ? b.maxY : b.maxX
    const center = (lo + hi) / 2
    const gravity = b.sum / b.count
    totalOffset += (gravity - center) / (dim / 2)
    nComps++
  }

  return { nComps, meanOffset: nComps > 0 ? totalOffset / nComps : 0 }
}

/**
 * Remove outlier (x, y) pairs where y deviates from the median
 * by more than `threshold` MADs. Skips y === -1 entries.
 */
export function filterOutliersByMAD(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  threshold = 3,
): { filteredXs: number[]; filteredYs: number[] } {
  const validYs: number[] = []
  for (let i = 0; i < ys.length; i++) {
    if (ys[i] !== -1) validYs.push(ys[i])
  }

  const { median, mad } = medianAbsoluteDeviation(validYs)
  // Scale MAD to approximate standard deviation (for normal distribution)
  const scaledMad = mad * 1.4826

  const filteredXs: number[] = []
  const filteredYs: number[] = []

  // When scaledMad is 0, all non-outlier values are identical — only keep
  // points at the median (anything else is an outlier by definition).
  const limit = scaledMad === 0 ? 0 : threshold * scaledMad

  for (let i = 0; i < xs.length; i++) {
    if (ys[i] === -1) continue
    if (Math.abs(ys[i] - median) <= limit) {
      filteredXs.push(xs[i])
      filteredYs.push(ys[i])
    }
  }

  return { filteredXs, filteredYs }
}

/**
 * Rotate a single-channel grayscale buffer by 90/180/270 degrees.
 * Pure pixel shuffling — no sharp dependency.
 */
export function rotateGray(
  gray: Uint8Array,
  w: number,
  h: number,
  deg: 90 | 180 | 270,
): { gray: Uint8Array; width: number; height: number } {
  if (deg === 180) {
    const out = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        out[(h - 1 - y) * w + (w - 1 - x)] = gray[y * w + x]
      }
    }
    return { gray: out, width: w, height: h }
  }
  // 90° clockwise: (x,y) → (h-1-y, x), new dims = h×w
  if (deg === 90) {
    const out = new Uint8Array(h * w)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        out[x * h + (h - 1 - y)] = gray[y * w + x]
      }
    }
    return { gray: out, width: h, height: w }
  }
  // 270° clockwise: (x,y) → (y, w-1-x), new dims = h×w
  const out = new Uint8Array(h * w)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out[(w - 1 - x) * h + y] = gray[y * w + x]
    }
  }
  return { gray: out, width: h, height: w }
}
