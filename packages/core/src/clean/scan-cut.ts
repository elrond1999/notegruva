/**
 * Whether a page was cut off by the scanner, not by us: the scan frame was
 * smaller than the sheet, so ink runs right up to the frame's edge.
 *
 * Runs on the page exactly as it came in, before it is turned or cropped, so
 * the edge is the scanner's own: every page of a wrong-format scan is cut on
 * the same edge whichever way the sheet was fed. See docs/spec.md, *Scan check*.
 *
 * The scanner (a Lexmark CX923de) leaves a white band of 3 mm along every edge,
 * in Letter and in A3 alike, so music that is cut starts exactly where the band
 * ends. A whole page printed close to its edge has more white than that. The
 * band is a length, not a share of the frame, so the frame's real size has to be
 * known: the image alone does not tell A3 from A4. A note set's content can be
 * 299 mm tall and 212 mm wide, so A4 cuts too.
 */
import sharp from "sharp"
import { detectWithTesseract } from "@notegruva/ocr"

export type ScanEdge = "top" | "bottom" | "left" | "right"

export interface ScanCut {
  /** The edge of the scan frame the ink runs up to, before any turning. */
  edge: ScanEdge
  /** White between that edge and the first ink, as a share of the frame's
   *  size in that direction. */
  gap: number
}

/** Resolution of the check; high enough to keep a staff line, low enough to be fast. */
const ANALYSIS_WIDTH = 1275
/** Darker than this is ink. A scan is usually pure black and white. */
const INK_THRESHOLD = 128
/** White up to this wide is only the scanner's own band, so the sheet may go on
 *  past the frame. The band measures 3.0 mm; the next row of the check is 3.2. */
const MAX_GAP_MM = 3.1
/** A line needs this share of its pixels dark to count as ink, so dust does not. */
const MIN_INK = 0.006
/** A line this dark right at the frame is the scanner's own border or a spine.
 *  Further in it is a staff line the frame cut through, which is what we look for. */
const BORDER_INK = 0.6
const BORDER_ROWS = 1

/** Read a narrow strip with the suspected edge at the bottom. */
const EDGE_STRIP = 0.055
const EDGE_ROTATION: Record<ScanEdge, number> = { top: 180, bottom: 0, left: 270, right: 90 }
const OCR_BOX_PADDING = 2

interface InkBox {
  left: number
  top: number
  width: number
  height: number
}

function originalBox(box: InkBox, edge: ScanEdge, width: number, height: number): InkBox {
  switch (edge) {
    case "bottom": return box
    case "top": return { ...box, left: width - box.left - box.width, top: height - box.top - box.height }
    case "left": return { left: width - box.top - box.height, top: box.left, width: box.height, height: box.width }
    case "right": return { left: box.top, top: height - box.left - box.width, width: box.height, height: box.width }
  }
}

/** A legible copyright block can run close to the edge on a whole page.
 * Recognize a copyright block or a legible line with tapered edge ink.
 * Erase only the accepted OCR boxes and check the remaining ink again. */
async function removeWholeEdgeText(
  input: Buffer,
  gray: Uint8Array,
  width: number,
  height: number,
  evidence: ScanCutEvidence,
): Promise<boolean> {
  const { edge } = evidence
  const source = sharp(input)
  const { width: sourceWidth, height: sourceHeight } = await source.metadata()
  if (!sourceWidth || !sourceHeight) return false
  const vertical = edge === "left" || edge === "right"
  const sourceDepth = vertical ? sourceWidth : sourceHeight
  const stripDepth = Math.ceil(sourceDepth * EDGE_STRIP)
  const crop = vertical
    ? { left: edge === "left" ? 0 : sourceWidth - stripDepth, top: 0, width: stripDepth, height: sourceHeight }
    : { left: 0, top: edge === "top" ? 0 : sourceHeight - stripDepth, width: sourceWidth, height: stripDepth }
  // Crop in the scan's coordinates first. Sharp can apply a 90° rotation
  // before extraction when both operations are in the same pipeline.
  const strip = await source.extract(crop).flatten({ background: "#ffffff" }).grayscale()
    .raw().toBuffer({ resolveWithObject: true })
  const { data, info } = await sharp(strip.data, { raw: strip.info }).rotate(EDGE_ROTATION[edge])
    .resize({ width: 2200, withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true })
  const uprightWidth = vertical ? height : width
  const uprightHeight = vertical ? width : height
  const analyzedStripDepth = stripDepth / sourceDepth * uprightHeight
  const offset = uprightHeight - analyzedStripDepth
  const scaleX = uprightWidth / info.width
  const scaleY = analyzedStripDepth / info.height

  // Rotate only the strip. Put the OCR boxes back in the same edge-down
  // coordinate system before measuring ink, including for side-fed sheets.
  async function read(inverted: boolean) {
    const image = inverted ? await sharp(data).rotate(180).png().toBuffer() : data
    const lines = (await detectWithTesseract(image, { pageSegMode: 6, timeoutMs: 1500 }))
      .flatMap(({ text, box, mean }) => {
        if (box?.length !== 4) return []
        const [[x, y], , [x2, y2]] = box
        if (x < 0 || y < 0 || x2 > info.width || y2 > info.height || x >= x2 || y >= y2) return []
        return [{ text, mean, order: y, ...(inverted
          ? { left: info.width - x2, top: info.height - y2, right: info.width - x, bottom: info.height - y }
          : { left: x, top: y, right: x2, bottom: y2 }) }]
      })
      .sort((a, b) => a.order - b.order)
    const start = lines.findIndex((line) => /\bcopyright\b|©/i.test(line.text))
    const end = lines.findIndex((line, i) => i > start && /\b(?:published by|all rights reserved)\b/i.test(line.text))
    const footer = start >= 0 && end > start ? lines.slice(start, end + 1) : []
    const wholeFooter = footer.every(line => line.bottom < info.height - OCR_BOX_PADDING) ? footer : []
    const edgePosition = uprightHeight * (1 - evidence.gap) - 1
    const wholeLines = lines.filter((line) => {
      // A readable fragment can still be clipped. Look for a thin fringe of
      // descenders at the edge and substantially more ink inside the same line.
      if (line.mean < 0.9 || !/\p{L}{3,}\s+\p{L}{3,}/u.test(line.text)) return false
      const bottom = offset + line.bottom * scaleY
      const top = offset + line.top * scaleY
      if (Math.abs(bottom - 1 - edgePosition) > 2 || bottom >= uprightHeight - OCR_BOX_PADDING) return false
      const left = Math.max(0, Math.floor(line.left * scaleX))
      const right = Math.min(uprightWidth, Math.ceil(line.right * scaleX))
      const countInk = (y: number) => {
        const box = originalBox({ left, top: y, width: right - left, height: 1 }, edge, width, height)
        let count = 0
        for (let row = box.top; row < box.top + box.height; row++) {
          for (let x = box.left; x < box.left + box.width; x++) {
            if (gray[row * width + x] < INK_THRESHOLD) count++
          }
        }
        return count
      }
      let peak = 0
      for (let y = Math.max(0, Math.ceil(top)); y < Math.round(edgePosition); y++) {
        peak = Math.max(peak, countInk(y))
      }
      const fringe = countInk(Math.round(edgePosition))
      // The line should contain gaps between glyphs. A staff rule crossing
      // the OCR box must keep its warning even if OCR found readable words.
      return fringe > 0 && fringe * 4 <= peak && peak < (right - left) * 0.8
    })

    return [...new Set([...wholeFooter, ...wholeLines])]
  }
  const first = await read(false)
  const removableLines = first.length ? first : await read(true)
  for (const line of removableLines) {
    const left = Math.max(0, Math.floor(line.left * scaleX) - OCR_BOX_PADDING)
    const right = Math.min(uprightWidth, Math.ceil(line.right * scaleX) + OCR_BOX_PADDING)
    const top = Math.max(0, Math.floor(offset + line.top * scaleY) - OCR_BOX_PADDING)
    const bottom = Math.min(uprightHeight, Math.ceil(offset + line.bottom * scaleY) + OCR_BOX_PADDING)
    const ink = originalBox({ left, top, width: right - left, height: bottom - top }, edge, width, height)
    for (let y = ink.top; y < ink.top + ink.height; y++) {
      const start = y * width + ink.left
      gray.fill(255, start, start + ink.width)
    }
  }
  return removableLines.length > 0
}

interface ScanCutEvidence extends ScanCut {
  inkShare: number
}

function findScanCutEvidence(
  gray: Uint8Array,
  width: number,
  height: number,
  longSideMm: number,
): ScanCutEvidence | null {
  const limit = Math.floor((MAX_GAP_MM / longSideMm) * Math.max(width, height))
  const rows = new Int32Array(height)
  const columns = new Int32Array(width)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (gray[y * width + x] < INK_THRESHOLD) {
        rows[y]++
        columns[x]++
      }
    }
  }
  const gapFrom = (edge: ScanEdge, ink: Int32Array, lineLength: number, reverse: boolean): ScanCutEvidence | null => {
    for (let d = 0; d <= limit && d < ink.length; d++) {
      const count = ink[reverse ? ink.length - 1 - d : d]
      if (d <= BORDER_ROWS && count >= lineLength * BORDER_INK) return null
      if (count >= lineLength * MIN_INK) return { edge, gap: d / ink.length, inkShare: count / lineLength }
    }
    return null
  }
  const candidates = [
    gapFrom("top", rows, width, false),
    gapFrom("bottom", rows, width, true),
    gapFrom("left", columns, height, false),
    gapFrom("right", columns, height, true),
  ]
  return candidates.reduce<ScanCutEvidence | null>(
    (best, candidate) => candidate && (!best || candidate.gap < best.gap) ? candidate : best,
    null,
  )
}

/** The closest edge the ink comes to, when it is close enough. Pure, for tests. */
export function findScanCut(
  gray: Uint8Array,
  width: number,
  height: number,
  longSideMm: number,
): ScanCut | null {
  const evidence = findScanCutEvidence(gray, width, height, longSideMm)
  return evidence ? { edge: evidence.edge, gap: evidence.gap } : null
}

/** Check a raw scan on a frame whose longer side is `longSideMm`. */
export async function detectScanCut(input: Buffer, longSideMm: number): Promise<ScanCut | null> {
  const { data, info } = await sharp(input)
    .flatten({ background: "#ffffff" })
    .grayscale()
    .resize({ width: ANALYSIS_WIDTH, withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const { width, height } = info
  const checkedEdges = new Set<ScanEdge>()
  while (true) {
    const evidence = findScanCutEvidence(data, width, height, longSideMm)
    if (!evidence) return null
    const { edge, gap, inkShare } = evidence
    if (inkShare >= BORDER_INK || checkedEdges.has(edge)) return { edge, gap }
    checkedEdges.add(edge)
    try {
      if (await removeWholeEdgeText(input, data, width, height, evidence)) continue
    } catch {
      // Keep ambiguous evidence when the OCR engine is unavailable.
    }
    return { edge, gap }
  }
}
