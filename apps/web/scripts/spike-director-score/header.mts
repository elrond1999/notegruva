/**
 * Spike (director score): find the clef + key signature at the start of each
 * staff. Every line of a part starts with the same clef and key, so the header
 * is the longest prefix where two lines of the same part look the same.
 */
import type { Gray, Staff } from "./detect.mts"

const INK = 170

function colMask(g: Gray, s: Staff, x: number): boolean[] {
  // ink in the staff band, relative to the local top line, staff-line rows skipped
  const top = Math.round(s.refTop + s.shift[Math.min(g.w - 1, x)])
  const out: boolean[] = []
  const lines = [0, 1, 2, 3, 4].map((k) => top + Math.round(k * s.pitch))
  for (let dy = Math.round(-s.pitch); dy <= Math.round(s.pitch * 5); dy++) {
    const y = top + dy
    if (lines.some((l) => Math.abs(l - y) <= 1)) continue
    out.push(y >= 0 && y < g.h && x < g.w && g.data[y * g.w + x] < INK)
  }
  return out
}

/** Width (analysis px, from staff.left) where staves a and b stop matching. */
export function commonPrefix(g: Gray, a: Staff, b: Staff, gb: Gray = g): number {
  const maxW = Math.min(a.pitch * 14, a.right - a.left, b.right - b.left)
  const win = Math.max(3, Math.round(a.pitch * 0.5))
  const diffs: number[] = []
  let lastInk = 0
  for (let dx = 0; dx < maxW; dx++) {
    const ma = colMask(g, a, a.left + dx)
    const mb = colMask(gb, b, b.left + dx)
    // tolerate 1-2 px of horizontal jitter: compare with the best of b's neighbours
    let best = Infinity
    for (const j of [-2, -1, 0, 1, 2]) {
      const mbj = j === 0 ? mb : colMask(gb, b, b.left + dx + j)
      let x = 0
      let u = 0
      for (let i = 0; i < Math.min(ma.length, mbj.length); i++) {
        if (ma[i] || mbj[i]) u++
        if (ma[i] !== mbj[i]) x++
      }
      const d = u === 0 ? 0 : x / u
      if (d < best) best = d
    }
    diffs.push(best)
    if (ma.some(Boolean)) {
      // mean over the window ending here
      const w = diffs.slice(-win)
      const mean = w.reduce((s, v) => s + v, 0) / w.length
      if (dx > a.pitch * 2.5 && mean > 0.5) return lastInk
    }
    if (ma.some(Boolean) && diffs[diffs.length - 1] < 0.5) lastInk = dx
  }
  return lastInk
}

/** Header width (analysis px) for a part: the median over pairs of its staves after the first. */
export function headerWidth(g: Gray, staves: Staff[]): number {
  const full = staves.filter((s) => s.right - s.left > s.pitch * 30)
  const widths: number[] = []
  for (let i = 1; i + 1 < full.length; i++) {
    const w = commonPrefix(g, full[i], full[i + 1])
    if (w > full[i].pitch * 2) widths.push(w)
  }
  if (widths.length === 0) return staves[0] ? staves[0].pitch * 6 : 0
  // a pair stops early when jitter or a note breaks the match, and only runs
  // long when the music itself repeats: take the widest width two pairs share
  widths.sort((x, y) => y - x)
  const tol = staves[0].pitch * 0.3
  const shared = widths.find((w) => widths.filter((v) => Math.abs(v - w) <= tol).length >= 2) ?? widths[widths.length - 1]
  return shared + Math.round(staves[0].pitch * 0.6)
}
