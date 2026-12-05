/**
 * Count "staff-like systems" in an image — runs of ≥3 close-set horizontal
 * ink bands. Used by the orient stage to validate that a proposed 90°/270°
 * rotation actually exposes sheet-music staff lines. A monochrome cover
 * with vertical text columns can confuse Sobel/profile-based orientation
 * detection into "rotate 90°", but its rotated form still has no staff
 * systems — comparing pre- vs post-rotation staff counts catches this.
 *
 * Two passes (800 and 1600 wide). High-resolution PDF pages (4000+ px)
 * lose faint staff lines at 800; lower-resolution scans lose them above
 * 1600 when 5 staff lines merge into a single thick ink region. The max
 * across both widths is the robust signal.
 */

import sharp from "sharp"
import { projectionProfile } from "@notegruva/image"

const ANALYSIS_WIDTHS = [800, 1600] as const

const INK_ROW_INK_FRACTION = 0.05
const STAFF_MERGE_GAP = 15
const MIN_STAFF_HEIGHT = 20
const MIN_BAND_COUNT = 3
/**
 * Fallback signal for the bandCount filter: when a region's peak row fills
 * at least this fraction of the page width with ink, treat it as a staff
 * even if bandCount falls below MIN_BAND_COUNT. A staff line spans ~70–80%
 * of the page width on a single-staff part, so the row carrying it (with
 * noteheads and stems overlaid) reliably exceeds 0.40. Title/composer text
 * tops out around 0.30–0.36 even on dense covers. This catches dense
 * beamed parts where eighth- and sixteenth-note groups fuse the 5 staff
 * lines into one ink slab so bandCount drops to 1 — without this, a real
 * 11-system bass-clef part can register as 3 staves and look "short".
 */
const STAFF_ROW_INK_FRACTION = 0.4
/**
 * Gray-pixel value below which a pixel is considered ink. Matches the
 * INK_THRESHOLD constants in clean/crop, clean/detect-bleed and the
 * splitter — faint scans where staff lines render around gray ~180 fall
 * under projectionProfile's default threshold of 128, so the staff lines
 * register as zero ink and a perfectly normal music page looks like a
 * cover. Using 200 lines up with the rest of the pipeline and keeps
 * staff detection robust on low-contrast scans.
 */
const INK_THRESHOLD = 200

export interface StaffBand {
  top: number
  bottom: number
}

/**
 * Find the staff systems in a grayscale raster: the vertical bands, top to
 * bottom, that pass the staff test (≥3 close-set ink bands, or one row
 * carrying a staff-line's worth of ink).
 *
 * `tiltDeg` reads the rows along a line tilted by that angle, for a page that
 * is not straight yet. The returned bands are then in the tilted frame.
 */
export function findStaffSystems(
  gray: Uint8Array,
  w: number,
  h: number,
  tiltDeg = 0,
): StaffBand[] {
  const profile = projectionProfile(gray, w, h, tiltDeg, INK_THRESHOLD)
  const inkThreshold = w * INK_ROW_INK_FRACTION

  const bands: StaffBand[] = []
  let inBand = false
  let bandStart = 0
  for (let y = 0; y < h; y++) {
    const ink = profile[y] > inkThreshold
    if (ink && !inBand) {
      inBand = true
      bandStart = y
    } else if (!ink && inBand) {
      inBand = false
      bands.push({ top: bandStart, bottom: y })
    }
  }
  if (inBand) bands.push({ top: bandStart, bottom: h })

  const merged: StaffBand[] = []
  for (const band of bands) {
    const prev = merged[merged.length - 1]
    if (prev && band.top - prev.bottom < STAFF_MERGE_GAP) {
      prev.bottom = band.bottom
    } else {
      merged.push({ ...band })
    }
  }

  const rowInkThreshold = w * STAFF_ROW_INK_FRACTION
  const systems: StaffBand[] = []
  for (const r of merged) {
    if (r.bottom - r.top < MIN_STAFF_HEIGHT) continue
    let bandCount = 0
    for (const b of bands) {
      if (b.top >= r.top && b.bottom <= r.bottom) bandCount++
    }
    let maxRowInk = 0
    for (let y = r.top; y < r.bottom; y++) {
      if (profile[y] > maxRowInk) maxRowInk = profile[y]
    }
    if (bandCount >= MIN_BAND_COUNT || maxRowInk >= rowInkThreshold) systems.push(r)
  }
  return systems
}

/**
 * Tilts tried by the tilt-tolerant count, in degrees. A staff is found from
 * its rows: five thin lines with white between them. On a page scanned 1°
 * off, a line 700 px long drifts 12 px, more than the gap between two lines,
 * so the lines smear into one grey slab and neither staff test passes
 * (F Horn page 2 of note set Zcd_TgHB7RNAzmabQM9ca, 3.1° off, counted 1 staff
 * of 7). Reading the rows along the tilt undoes that. Half-degree steps leave
 * at most 0.25° of drift, about 3 px over an 800 px page; ±4° covers what a
 * sheet laid by hand on the glass gets.
 */
const TILT_STEP_DEG = 0.5
const TILT_MAX_DEG = 4

export interface CountStaffOptions {
  /**
   * Find the page's tilt first and count along it too. For a page that has not
   * been deskewed yet (the orient stage). A page that is already straight
   * (the clean stage) should leave this off.
   */
  tiltTolerant?: boolean
}

async function grayAtWidth(buf: Buffer, analysisWidth: number) {
  const meta = await sharp(buf).metadata()
  const origW = meta.width ?? 0
  const origH = meta.height ?? 0
  if (origW === 0 || origH === 0) return null

  const scale = Math.min(1, analysisWidth / origW)
  const w = Math.round(origW * scale)
  const h = Math.round(origH * scale)

  const grayBuf = await sharp(buf).resize(w, h).grayscale().raw().toBuffer()
  return { gray: new Uint8Array(grayBuf.buffer, grayBuf.byteOffset, grayBuf.length), w, h }
}

/**
 * The tilt at which the page's rows are sharpest: along the true tilt every
 * staff line and text line falls into few rows, so the row profile jumps
 * between ink and white; off it the profile is smooth. This is the usual
 * projection-profile deskew measure (sum of squared row-to-row steps).
 *
 * The count is taken at this one tilt (and straight), not as the best count
 * over all tilts: a wrong tilt can smear the lines of a text block into each
 * other until they pass for staves, and a cover must not gain staves that way.
 */
function findTilt(gray: Uint8Array, w: number, h: number): number {
  let bestTilt = 0
  let bestSharpness = -1
  for (let tilt = -TILT_MAX_DEG; tilt <= TILT_MAX_DEG; tilt += TILT_STEP_DEG) {
    const profile = projectionProfile(gray, w, h, tilt, INK_THRESHOLD)
    let sharpness = 0
    for (let y = 1; y < profile.length; y++) {
      const step = profile[y] - profile[y - 1]
      sharpness += step * step
    }
    // A tie goes to the smaller tilt, so a straight page stays at 0.
    if (sharpness > bestSharpness || (sharpness === bestSharpness && Math.abs(tilt) < Math.abs(bestTilt))) {
      bestSharpness = sharpness
      bestTilt = tilt
    }
  }
  return bestTilt
}

/**
 * Robust horizontal staff-system count: max across two analysis widths.
 */
export async function countStaffSystems(
  buf: Buffer,
  options: CountStaffOptions = {},
): Promise<number> {
  const rasters = []
  for (const width of ANALYSIS_WIDTHS) {
    const raster = await grayAtWidth(buf, width)
    if (raster) rasters.push(raster)
  }
  if (rasters.length === 0) return 0

  // The tilt is measured on the smallest raster. The straight count stays in:
  // a mismeasured tilt must never make a page count fewer staves than it does
  // read straight.
  const tilts = [0]
  if (options.tiltTolerant) {
    const tilt = findTilt(rasters[0].gray, rasters[0].w, rasters[0].h)
    if (tilt !== 0) tilts.push(tilt)
  }

  let best = 0
  for (const { gray, w, h } of rasters) {
    for (const tilt of tilts) {
      const n = findStaffSystems(gray, w, h, tilt).length
      if (n > best) best = n
    }
  }
  return best
}
