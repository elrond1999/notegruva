/**
 * A copy of a page that may be shown to an AI model.
 *
 * Sheet music is licensed: its staves and notes must never reach a model
 * vendor, and a coding agent that opens an image sends it to one. So an
 * agent looks at a page only through `maskSheetImage`. It covers the staves
 * with grey blocks and keeps the rest of the scan (title, part name, credits,
 * footer, margin text).
 *
 * It fails closed, with two checks on its own result:
 * 1. The same search again, with the eager settings. What it finds is covered
 *    too.
 * 2. `detectMusicRegions`, the pipeline's own music detector. It works in
 *    another way (ink per row), so it does not share this code's blind spots.
 *    A band it still calls music is covered edge to edge. Colour photos are
 *    left out of this check, the way the extract stage leaves them out: the
 *    detector takes a photo for music, and a cover would lose its picture.
 * If a staff is still found after that, or anything throws, no pixel of the
 * scan is returned: the caller gets a drawing of the page's OCR lines instead
 * (`kind: "text-only"`).
 *
 * The result carries a mark (`stampPng`). `.claude/hooks/sheet-image-gate.sh`
 * lets an agent open an image only when it has one.
 *
 * Development tooling only. Nothing in the product calls this.
 */
import { detectPhotoRegions, getImageOps, type PhotoRegion } from "@notegruva/image"
import { detectMusicRegions } from "../pipeline/stages/extract-stage.js"
import { findStaffCover, transpose } from "./staff-mask.js"
import { stampPng } from "./stamp.js"

export { findStaffCover, inkMap } from "./staff-mask.js"
export type { StaffCover, StaffCoverOptions } from "./staff-mask.js"
export { stampPng, hasImageOkMark, IMAGE_OK_MARK } from "./stamp.js"

/** Longest side of the result. Enough to read a footer, and what a model is
 *  given anyway. The search runs at this size too, so the cover and the
 *  picture can never be out of step. */
const MAX_SIDE = 2000

/** Below this the search has nothing to work with. */
const MIN_SIDE = 64

/** Grey of a covered pixel. */
const COVER_GRAY = 190

/** How many times the leftover search may add to the cover before giving up. */
const MAX_ROUNDS = 3

/** One OCR line, as the extract stage stores it (`OcrLine`). */
export interface MaskTextLine {
  text: string
  height: number
  centerY: number
  centerX?: number
}

export interface MaskSheetOptions {
  /** The page's OCR lines, drawn when the scan itself cannot be shown. */
  lines?: readonly MaskTextLine[]
  /** Size of the page the lines were read on, in the lines' own pixels. */
  linesPageWidth?: number
  linesPageHeight?: number
}

export interface MaskedSheet {
  /** A marked PNG, in grey scale, that may be shown to a model. */
  png: Buffer
  /** "masked": the scan with its staves covered. "text-only": no scan pixels. */
  kind: "masked" | "text-only"
  width: number
  height: number
  /** Staves covered (0 for text-only). */
  staves: number
  /** Share of the page that is covered (0 for text-only). */
  coveredShare: number
  /** Why the scan was not shown, for text-only. */
  reason?: string
}

export interface Covered {
  /** The raster as it came in. */
  source: Uint8Array
  /** The raster with every covered pixel painted grey. */
  gray: Uint8Array
  /** 1 on every covered pixel: the staves and the lone lines. */
  mask: Uint8Array
  /** 1 on every pixel a check blanks before it searches for leftover music:
   *  the staves' covers and the lines that are surely no staff line (see
   *  `StaffCover.lines` and `StaffCover.settled`). */
  blankForChecks: Uint8Array
  width: number
  height: number
  staves: number
  coveredShare: number
}

/** Paint the cover: `gray` and `coveredShare` follow `mask`. */
function paint(covered: Covered): void {
  let count = 0
  for (let i = 0; i < covered.mask.length; i++) {
    if (covered.mask[i] === 1) {
      covered.gray[i] = COVER_GRAY
      count++
    }
  }
  covered.coveredShare = count / covered.mask.length
}

/** Cover the staves of a raster, or say why it could not be done safely. */
export function coverRaster(gray: Uint8Array, width: number, height: number): Covered | { reason: string } {
  const sure = findStaffCover(gray, width, height)
  const eager = findStaffCover(gray, width, height, { sensitive: true })
  const blankForChecks = sure.mask
  for (let i = 0; i < blankForChecks.length; i++) blankForChecks[i] |= eager.mask[i]
  let staves = Math.max(sure.staves, eager.staves)

  // Search the result again, with the covered staves as blank paper. What is
  // found is covered too. A page that still shows a staff after a few rounds
  // is one this code does not understand: give up.
  const blanked = Uint8Array.from(gray)
  let clean = false
  for (let round = 0; round < MAX_ROUNDS && !clean; round++) {
    for (let i = 0; i < blankForChecks.length; i++) if (blankForChecks[i] === 1) blanked[i] = 255
    const left = findStaffCover(blanked, width, height, { sensitive: true })
    clean = left.staves === 0
    if (!clean) {
      for (let i = 0; i < blankForChecks.length; i++) blankForChecks[i] |= left.mask[i]
      staves += left.staves
    }
  }
  if (!clean) return { reason: "a staff was still found after covering" }

  const mask = blankForChecks.map((v, i) => v | sure.lines[i])
  for (let i = 0; i < blankForChecks.length; i++) blankForChecks[i] |= sure.settled[i]
  const covered: Covered = {
    source: gray,
    gray: Uint8Array.from(gray),
    mask,
    blankForChecks,
    width,
    height,
    staves,
    coveredShare: 0,
  }
  paint(covered)
  return covered
}

/** The detector's bands start a little above a staff's first line. A stem or
 *  a note on ledger lines reaches further, so each band is widened by this
 *  share of the page (about four staff spaces on a part). */
const BAND_PAD = 0.03

/** The rows the pipeline's music detector calls music, as [from, to) rows. */
async function musicRows(gray: Uint8Array, width: number, height: number): Promise<Array<[number, number]>> {
  const png = await getImageOps().fromGrayRaw({ data: gray, width, height })
  const regions = await detectMusicRegions(png)
  const pad = Math.round(height * BAND_PAD)
  return regions.map((r) => [
    Math.max(0, Math.floor(r.topFrac * height) - pad),
    Math.min(height, Math.ceil(r.bottomFrac * height) + pad),
  ])
}

/**
 * The second check: cover every band `detectMusicRegions` still calls music,
 * on the page as it is and lying on its side. Returns false when it finds
 * music even after that.
 */
export async function coverLeftoverBands(covered: Covered, photos: Uint8Array): Promise<boolean> {
  const { source, mask, blankForChecks, width, height } = covered
  const blanked = (): Uint8Array => source.map((v, i) => (blankForChecks[i] === 1 || photos[i] === 1 ? 255 : v))

  for (const [from, to] of await musicRows(blanked(), width, height)) {
    blankForChecks.fill(1, from * width, to * width)
    mask.fill(1, from * width, to * width)
  }
  for (const [from, to] of await musicRows(transpose(blanked(), width, height), height, width)) {
    for (let y = 0; y < height; y++) {
      blankForChecks.fill(1, y * width + from, y * width + to)
      mask.fill(1, y * width + from, y * width + to)
    }
  }
  paint(covered)

  const upright = await musicRows(blanked(), width, height)
  const sideways = await musicRows(transpose(blanked(), width, height), height, width)
  return upright.length === 0 && sideways.length === 0
}

/** 1 on every pixel of a colour photo, at the raster's size. */
function photoPixels(regions: readonly PhotoRegion[], scale: number, width: number, height: number): Uint8Array {
  const photos = new Uint8Array(width * height)
  for (const region of regions) {
    const x0 = Math.max(0, Math.floor(region.x * scale))
    const x1 = Math.min(width, Math.ceil((region.x + region.width) * scale))
    const y1 = Math.min(height, Math.ceil((region.y + region.height) * scale))
    for (let y = Math.max(0, Math.floor(region.y * scale)); y < y1; y++) photos.fill(1, y * width + x0, y * width + x1)
  }
  return photos
}

const escapeXml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** A drawing of the page's OCR lines where they sit, on white. No scan pixels. */
async function drawTextOnly(
  width: number,
  height: number,
  reason: string,
  options: MaskSheetOptions,
): Promise<MaskedSheet> {
  const lines = options.lines ?? []
  const sx = options.linesPageWidth ? width / options.linesPageWidth : 0
  const sy = options.linesPageHeight ? height / options.linesPageHeight : sx
  const scaleY = sy || 1
  const scaleX = sx || scaleY
  const banner = 44
  const texts = lines
    .filter((l) => l.text.trim().length > 0)
    .map((l) => {
      const size = Math.max(9, Math.min(60, Math.round(l.height * scaleY * 0.8)))
      const y = Math.round(l.centerY * scaleY + size * 0.35) + banner
      const centered = l.centerX !== undefined && sx > 0
      const x = centered ? Math.round((l.centerX as number) * scaleX) : Math.round(width * 0.04)
      const anchor = centered ? "middle" : "start"
      return `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}">${escapeXml(l.text)}</text>`
    })
  const note =
    lines.length > 0
      ? "Text only: OCR lines where they sit on the page."
      : "Text only, and no OCR lines were given."
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + banner}"
  font-family="Helvetica, Arial, sans-serif" fill="#111">
<rect width="100%" height="100%" fill="#fff"/>
<rect width="100%" height="${banner}" fill="#444"/>
<text x="10" y="18" font-size="14" fill="#fff">${escapeXml(note)}</text>
<text x="10" y="36" font-size="13" fill="#fff">The scan is not shown: ${escapeXml(reason)}.</text>
${texts.join("\n")}
</svg>`
  const png = await getImageOps().toPng(Buffer.from(svg))
  return {
    png: stampPng(png, "text-only"),
    kind: "text-only",
    width,
    height: height + banner,
    staves: 0,
    coveredShare: 0,
    reason,
  }
}

/**
 * Make the copy of a page that an AI model may see: the scan with its staves
 * covered, or a text-only drawing when that cannot be done safely.
 *
 * Never throws for a bad image: that also ends in a text-only drawing.
 */
export async function maskSheetImage(image: Buffer, options: MaskSheetOptions = {}): Promise<MaskedSheet> {
  const ops = getImageOps()
  let width = 1000
  let height = 1414
  try {
    const meta = await ops.metadata(image)
    if (meta.width === 0 || meta.height === 0) return await drawTextOnly(width, height, "the image has no size", options)
    const scale = Math.min(1, MAX_SIDE / Math.max(meta.width, meta.height))
    width = Math.max(1, Math.round(meta.width * scale))
    height = Math.max(1, Math.round(meta.height * scale))
    if (Math.min(width, height) < MIN_SIDE) {
      return await drawTextOnly(width, height, "the image is too small to search for staves", options)
    }
    const raw = await ops.grayscaleRaw(image, width, height)
    const covered = coverRaster(raw.data, raw.width, raw.height)
    if ("reason" in covered) return await drawTextOnly(width, height, covered.reason, options)
    const photos = photoPixels((await detectPhotoRegions(image)).regions, scale, raw.width, raw.height)
    if (!(await coverLeftoverBands(covered, photos))) {
      return await drawTextOnly(width, height, "the music detector still found music after covering", options)
    }
    const png = await ops.fromGrayRaw({ data: covered.gray, width: covered.width, height: covered.height })
    return {
      png: stampPng(png, "masked"),
      kind: "masked",
      width: covered.width,
      height: covered.height,
      staves: covered.staves,
      coveredShare: covered.coveredShare,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error"
    return drawTextOnly(width, height, `the image could not be read (${message})`, options)
  }
}
