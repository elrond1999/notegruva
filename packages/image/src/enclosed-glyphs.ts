/**
 * Enclosed-glyph candidate detection — find circle/box-framed glyphs (e.g.
 * rehearsal letters on sheet music) in a grayscale raster, pure pixels.
 *
 * The approach: erase long line runs (staff lines, barlines) so a frame that
 * touches them stays its own connected component, label components, then keep
 * the ones shaped like a hollow enclosure: roughly square, ring-like fill
 * ratio, and "closed" along rays cast outward from the centre. Classification
 * of what's *inside* the enclosure is the caller's job (OCR on a crop) — this
 * module only finds where to look.
 */

/** Pixels darker than this are ink. */
const INK_THRESHOLD = 160

/** Horizontal dark runs longer than this fraction of the image width are
 *  treated as staff lines / system rules and erased. Frame strokes are far
 *  shorter (a frame is ~2-4% of page width). */
const MAX_HORIZONTAL_RUN_FRAC = 0.06

/** Vertical dark runs longer than this fraction of the image height are
 *  treated as barlines / braces and erased. Set above typical single-staff
 *  barline height so the sides of a box-framed glyph (~2% of height)
 *  survive, while tall system-break barlines that would otherwise glue a
 *  frame to the staff component are removed. */
const MAX_VERTICAL_RUN_FRAC = 0.025

/** Candidate frame diameter, as a fraction of image width. Sheet-music
 *  rehearsal frames print at ~2.5-3% of page width across publishers. */
const MIN_DIAMETER_FRAC = 0.016
const MAX_DIAMETER_FRAC = 0.045

/** Frames are visually square; allow modest skew/merge slack. */
const MIN_ASPECT = 0.72
const MAX_ASPECT = 1.4

/** Ink fraction of the bounding box. A hollow frame (plus the glyph inside
 *  when their strokes touch) lands well inside this band; solid blobs
 *  (noteheads) and sparse line fragments fall outside. */
const MIN_FILL = 0.08
const MAX_FILL = 0.6

export interface EnclosedGlyphCandidate {
  /** Bounding box in the coordinates of the input raster. */
  left: number
  top: number
  width: number
  height: number
  /** Ink fraction of the bounding box (diagnostic). */
  fill: number
}

/**
 * Erase long straight dark runs — horizontal first (staff lines), then
 * vertical (barlines) on the intermediate result so a barline whose staff
 * lines are already gone is measured at its full remaining length.
 * Returns a copy; the input raster is untouched.
 */
export function eraseLineRuns(gray: Uint8Array, width: number, height: number): Uint8Array {
  const out = Uint8Array.from(gray)
  const maxHRun = Math.round(width * MAX_HORIZONTAL_RUN_FRAC)
  for (let y = 0; y < height; y++) {
    let runStart = -1
    for (let x = 0; x <= width; x++) {
      const dark = x < width && gray[y * width + x] < INK_THRESHOLD
      if (dark && runStart < 0) runStart = x
      if (!dark && runStart >= 0) {
        if (x - runStart > maxHRun) {
          for (let i = runStart; i < x; i++) out[y * width + i] = 255
        }
        runStart = -1
      }
    }
  }
  const maxVRun = Math.round(height * MAX_VERTICAL_RUN_FRAC)
  for (let x = 0; x < width; x++) {
    let runStart = -1
    for (let y = 0; y <= height; y++) {
      const dark = y < height && out[y * width + x] < INK_THRESHOLD
      if (dark && runStart < 0) runStart = y
      if (!dark && runStart >= 0) {
        if (y - runStart > maxVRun) {
          for (let i = runStart; i < y; i++) out[i * width + x] = 255
        }
        runStart = -1
      }
    }
  }
  return out
}

interface ComponentBox {
  minX: number
  maxX: number
  minY: number
  maxY: number
  count: number
}

/** 8-connected component bounding boxes (8-connectivity keeps a frame whole
 *  across the small notches the line erasure leaves where lines crossed it). */
function componentBoxes(gray: Uint8Array, width: number, height: number): ComponentBox[] {
  const n = width * height
  const parent = new Int32Array(n)
  for (let i = 0; i < n; i++) parent[i] = i

  function find(x: number): number {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  function union(a: number, b: number): void {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x
      if (gray[idx] >= INK_THRESHOLD) continue
      if (x + 1 < width && gray[idx + 1] < INK_THRESHOLD) union(idx, idx + 1)
      if (y + 1 < height && gray[idx + width] < INK_THRESHOLD) union(idx, idx + width)
      if (y + 1 < height && x + 1 < width && gray[idx + width + 1] < INK_THRESHOLD) union(idx, idx + width + 1)
      if (y + 1 < height && x - 1 >= 0 && gray[idx + width - 1] < INK_THRESHOLD) union(idx, idx + width - 1)
    }
  }

  const boxes = new Map<number, ComponentBox>()
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x
      if (gray[idx] >= INK_THRESHOLD) continue
      const root = find(idx)
      let b = boxes.get(root)
      if (!b) {
        b = { minX: x, maxX: x, minY: y, maxY: y, count: 0 }
        boxes.set(root, b)
      }
      if (x < b.minX) b.minX = x
      if (x > b.maxX) b.maxX = x
      if (y < b.minY) b.minY = y
      if (y > b.maxY) b.maxY = y
      b.count++
    }
  }
  return [...boxes.values()]
}

/**
 * "Closed enclosure" test: cast rays from the box centre outward in each of
 * the four directions. Inside a frame the ray passes (optional glyph ink,
 * then) whitespace, then hits the frame stroke; for a solid blob the ray
 * never sees white before ink, and for an open shape some direction never
 * hits a stroke. Three parallel rays per direction tolerate the notches the
 * line erasure leaves and a glyph touching the frame on one side.
 */
function isEnclosure(gray: Uint8Array, width: number, b: ComponentBox): boolean {
  const cx = Math.round((b.minX + b.maxX) / 2)
  const cy = Math.round((b.minY + b.maxY) / 2)
  const bw = b.maxX - b.minX
  const bh = b.maxY - b.minY
  const dirs = [
    { dx: -1, dy: 0, limit: cx - b.minX },
    { dx: 1, dy: 0, limit: b.maxX - cx },
    { dx: 0, dy: -1, limit: cy - b.minY },
    { dx: 0, dy: 1, limit: b.maxY - cy },
  ]
  for (const { dx, dy, limit } of dirs) {
    const offsets: Array<[number, number]> =
      dx === 0
        ? [[0, 0], [Math.round(bw * 0.2), 0], [-Math.round(bw * 0.2), 0]]
        : [[0, 0], [0, Math.round(bh * 0.2)], [0, -Math.round(bh * 0.2)]]
    let rayHitStroke = false
    for (const [ox, oy] of offsets) {
      let sawWhite = false
      for (let i = 1; i <= limit; i++) {
        const x = cx + ox + dx * i
        const y = cy + oy + dy * i
        if (gray[y * width + x] >= INK_THRESHOLD) {
          sawWhite = true
        } else if (sawWhite) {
          rayHitStroke = true
          break
        }
      }
      if (rayHitStroke) break
    }
    if (!rayHitStroke) return false
  }
  return true
}

/**
 * Public form of the enclosure ray-test for an arbitrary region — callers
 * use it to validate sub-regions of a fused candidate against a raster they
 * pre-cleaned with `eraseLineRuns`. A sub-region that slices a frame open
 * (its cut side never crosses a stroke) fails; a sub-region containing the
 * complete frame passes.
 */
export function isEnclosedRegion(
  gray: Uint8Array,
  width: number,
  region: { left: number; top: number; width: number; height: number },
): boolean {
  return isEnclosure(gray, width, {
    minX: region.left,
    maxX: region.left + region.width - 1,
    minY: region.top,
    maxY: region.top + region.height - 1,
    count: 0,
  })
}

/**
 * Find circle/box-frame candidates in a grayscale raster. Works best on a
 * page downscaled to ~2000px width (frame ≈ 50px). Returns bounding boxes in
 * the input raster's coordinates, reading order (top-to-bottom, left-to-right).
 */
export function findEnclosedGlyphCandidates(
  gray: Uint8Array,
  width: number,
  height: number,
): EnclosedGlyphCandidate[] {
  const cleaned = eraseLineRuns(gray, width, height)
  const minD = Math.round(width * MIN_DIAMETER_FRAC)
  const maxD = Math.round(width * MAX_DIAMETER_FRAC)

  const candidates: EnclosedGlyphCandidate[] = []
  for (const b of componentBoxes(cleaned, width, height)) {
    const bw = b.maxX - b.minX + 1
    const bh = b.maxY - b.minY + 1
    if (bw < minD || bw > maxD || bh < minD || bh > maxD) continue
    const aspect = bw / bh
    if (aspect < MIN_ASPECT || aspect > MAX_ASPECT) continue
    const fill = b.count / (bw * bh)
    if (fill < MIN_FILL || fill > MAX_FILL) continue
    if (!isEnclosure(cleaned, width, b)) continue
    candidates.push({ left: b.minX, top: b.minY, width: bw, height: bh, fill })
  }
  candidates.sort((a, b) => a.top - b.top || a.left - b.left)
  return candidates
}
