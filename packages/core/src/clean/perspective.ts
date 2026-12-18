import { detectStaves, STAFF_ANALYSIS_WIDTH, type DetectedStaff } from "@notegruva/image"
import sharp from "sharp"

function median(values: number[]) {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
}

type Bounds = Pick<DetectedStaff, "top" | "left" | "right">

/** Fit the two margins independently. The first system is often indented,
 * and a short final system or a missing barline should not steer the fit. */
export function staffMargins(staves: Bounds[], width: number, height: number) {
  const full = staves.filter(s => s.right - s.left > width * 0.65)
  if (full.length < 5) return null
  const slopes = (key: "left" | "right") => {
    const pairs: number[] = []
    for (const a of full) for (const b of full) {
      if (b.top - a.top > height * 0.18) pairs.push((b[key] - a[key]) / (b.top - a.top))
    }
    if (!pairs.length) return null
    const slope = median(pairs)
    const start = median(full.map(s => s[key] - slope * s.top))
    return (y: number) => start + slope * y
  }
  const left = slopes("left"), right = slopes("right")
  if (!left || !right) return null
  const consistent = full.filter(s =>
    Math.max(Math.abs(s.left - left(s.top)), Math.abs(s.right - right(s.top))) < width * 0.006)
  if (consistent.length < Math.max(4, full.length * 0.7)) return null
  const first = consistent[0].top, last = consistent[consistent.length - 1].top
  if (last - first < height * 0.45) return null
  const span = (y: number) => right(y) - left(y)
  const change = Math.abs(span(first) - span(last)) / width
  if (change < 0.012 || change > 0.12) return null
  if (Math.max(Math.abs(left(last) - left(first)), Math.abs(right(last) - right(first))) > width * 0.12) return null
  return { left, right, first, last }
}

/** Only compress, never enlarge. A common target interval inside every
 * measured staff preserves both outer margins, including pencil marks. */
export async function correctPerspective(data: Buffer, width: number, height: number) {
  const analysis = await sharp(data, { raw: { width, height, channels: 1 } })
    .resize(STAFF_ANALYSIS_WIDTH).linear(2.65, 255 - 251 * 2.65)
    .toColourspace("b-w").raw().toBuffer({ resolveWithObject: true })
  const w = analysis.info.width, h = analysis.info.height
  const fit = staffMargins(detectStaves({ data: analysis.data, width: w, height: h }), w, h)
  if (!fit) return
  const { left, right, first, last } = fit
  const targetLeft = Math.max(left(first), left(last))
  const targetRight = Math.min(right(first), right(last))
  const row = Buffer.alloc(width)
  for (let y = 0; y < height; y++) {
    const t = Math.max(first, Math.min(last, y * h / height))
    const ratio = (right(t) - left(t)) / (targetRight - targetLeft)
    const offset = (left(t) - targetLeft * ratio) * width / w
    for (let x = 0; x < width; x++) {
      const source = x * ratio + offset
      const i = Math.floor(source)
      const index = y * width + i
      row[x] = i < 0 || i >= width ? 255 : i === width - 1 ? data[index]
        : Math.round(data[index] + (data[index + 1] - data[index]) * (source - i))
    }
    row.copy(data, y * width)
  }
}
