/**
 * A made-up page of sheet music, drawn straight into a raster, for the mask
 * tests. It knows which of its pixels are music and which are text, so a test
 * can say exactly what must be hidden and what must stay readable. No real
 * (licensed) page is needed.
 */

export interface SyntheticSheet {
  gray: Uint8Array
  /** 1 on every pixel of a staff line, note, stem, beam, barline or ledger line. */
  music: Uint8Array
  /** 1 on every pixel of the title, part name, credit, margin label and footer. */
  text: Uint8Array
  width: number
  height: number
}

export interface SyntheticOptions {
  width?: number
  height?: number
  /** Gray of the paper and of the ink. */
  paper?: number
  ink?: number
  /** Gray of the staff lines only (default: `ink`). */
  lineInk?: number
  /** "staves": a normal part. "one-line": a single-line percussion part.
   *  "text": no music at all, with an underlined title. "table": no music,
   *  a ruled table with text in its rows. */
  kind?: "staves" | "one-line" | "text" | "table"
  /** Lines per staff (default 5). */
  linesPerStaff?: number
  /** Draw long thin lines in the gap between the last two staves, the way
   *  hairpins and bracket lines fill it. They join the two staves into one
   *  stack of lines. */
  linesBetween?: boolean
  /** Add a dark block with texture, like a cover photo (below the text of a
   *  "text" page, where nothing is printed over it). */
  photo?: boolean
}

interface Canvas {
  sheet: SyntheticSheet
  ink: number
}

function rect(c: Canvas, layer: Uint8Array, x0: number, y0: number, w: number, h: number, value = c.ink): void {
  const { sheet } = c
  for (let y = Math.max(0, y0); y < Math.min(sheet.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(sheet.width, x0 + w); x++) {
      sheet.gray[y * sheet.width + x] = value
      layer[y * sheet.width + x] = 1
    }
  }
}

function ellipse(c: Canvas, layer: Uint8Array, cx: number, cy: number, rx: number, ry: number): void {
  const { sheet } = c
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      if (x < 0 || y < 0 || x >= sheet.width || y >= sheet.height) continue
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 1) continue
      sheet.gray[y * sheet.width + x] = c.ink
      layer[y * sheet.width + x] = 1
    }
  }
}

/** A row of letter-like shapes: a box outline with a bar in it, then a gap.
 *  Like real text, it has no long horizontal run of ink. */
function textRow(
  c: Canvas,
  x0: number,
  y0: number,
  letters: number,
  w: number,
  h: number,
  stroke: number,
  gap: number,
): void {
  const { text } = c.sheet
  for (let i = 0; i < letters; i++) {
    const x = x0 + i * (w + gap)
    if (i % 5 === 4) continue // a space between words
    rect(c, text, x, y0, w, stroke)
    rect(c, text, x, y0 + h - stroke, w, stroke)
    rect(c, text, x, y0, stroke, h)
    if (i % 2 === 0) rect(c, text, x + w - stroke, y0, stroke, h)
    if (i % 3 === 0) rect(c, text, x, y0 + Math.floor(h / 2), w, stroke)
  }
}

export function syntheticSheet(options: SyntheticOptions = {}): SyntheticSheet {
  const width = options.width ?? 1000
  const height = options.height ?? 1414
  const paper = options.paper ?? 245
  const ink = options.ink ?? 25
  const lineInk = options.lineInk ?? ink
  const kind = options.kind ?? "staves"
  const sheet: SyntheticSheet = {
    gray: new Uint8Array(width * height).fill(paper),
    music: new Uint8Array(width * height),
    text: new Uint8Array(width * height),
    width,
    height,
  }
  const c: Canvas = { sheet, ink }
  const { music } = sheet
  const u = width / 1000 // every size below is for a 1000 px wide page

  const px = (n: number): number => Math.max(1, Math.round(n * u))

  // Title (bold), part name (top left), credit (right, above the first staff).
  textRow(c, px(300), px(70), 12, px(26), px(40), px(8), px(8))
  textRow(c, px(60), px(150), 10, px(12), px(18), px(3), px(4))
  textRow(c, px(700), px(196), 22, px(8), px(12), px(2), px(3))
  // Footer in small print.
  textRow(c, px(250), height - px(60), 60, px(5), px(8), px(1), px(3))

  if (options.photo) {
    const layer = new Uint8Array(width * height)
    for (let y = px(950); y < px(1300); y++) {
      for (let x = px(200); x < px(800); x++) {
        // Blocky noise: dark, uneven, with no straight lines in it.
        const bx = x >> 2
        const by = y >> 2
        const v = 30 + (((bx * 73856093) ^ (by * 19349663)) >>> 3) % 110
        sheet.gray[y * width + x] = v
        layer[y * width + x] = 1
      }
    }
  }

  if (kind === "table") {
    // 14 rules, all the same distance apart, two upright rules, text in every row.
    const none = new Uint8Array(width * height)
    for (let row = 0; row <= 13; row++) rect(c, none, px(120), px(300 + row * 30), px(760), px(2))
    for (const x of [120, 400, 878]) rect(c, none, px(x), px(300), px(2), px(392))
    for (let row = 0; row < 13; row++) {
      textRow(c, px(132), px(309 + row * 30), 14, px(9), px(13), px(2), px(4))
      textRow(c, px(412), px(309 + row * 30), 26, px(9), px(13), px(2), px(4))
    }
    return sheet
  }

  if (kind === "text") {
    // An underlined heading and a block of body text.
    textRow(c, px(120), px(300), 14, px(16), px(24), px(4), px(5))
    rect(c, new Uint8Array(width * height), px(120), px(330), px(290), px(2))
    for (let row = 0; row < 12; row++) textRow(c, px(120), px(380 + row * 44), 40, px(10), px(16), px(2), px(4))
    return sheet
  }

  const space = px(10)
  const lineThick = px(2)
  const x0 = px(90)
  const x1 = px(940)
  const staffCount = kind === "one-line" ? 6 : 8
  for (let s = 0; s < staffCount; s++) {
    const top = px(260) + s * px(130)
    const lineCount = kind === "one-line" ? 1 : (options.linesPerStaff ?? 5)
    const bottom = top + (lineCount - 1) * space
    for (let l = 0; l < lineCount; l++) rect(c, music, x0, top + l * space, x1 - x0, lineThick, lineInk)
    // Label in the left margin, beside the staff.
    textRow(c, px(12), top + px(10), 4, px(10), px(14), px(2), px(4))
    // Barlines.
    const over = lineCount === 1 ? space * 2 : 0
    for (let x = x0; x <= x1; x += px(170)) rect(c, music, x, top - over, lineThick, bottom - top + lineThick + over * 2)
    // Notes with stems, some beamed.
    for (let i = 0, x = x0 + px(40); x < x1 - px(20); x += px(34), i++) {
      const step = ((i * 7 + s * 3) % 9) - 2 // half spaces from the top line, some outside the staff
      const cy = kind === "one-line" ? top + lineThick / 2 : top + (step * space) / 2
      ellipse(c, music, x, cy, px(6), px(4.5))
      const stemUp = i % 2 === 0
      const stemX = stemUp ? x + px(5) : x - px(6)
      const stemTop = stemUp ? cy - px(34) : cy
      rect(c, music, stemX, Math.round(stemTop), lineThick, px(34))
      if (i % 4 === 0) rect(c, music, stemX, Math.round(stemUp ? cy - px(34) : cy + px(30)), px(34), px(5))
    }
    if (options.linesBetween && s === staffCount - 2) {
      for (let l = 0; l < 4; l++) rect(c, music, x0 + px(60), bottom + px(18 + l * 18), px(640), lineThick)
    }
    // On the third staff: a note far above the staff, on ledger lines, with
    // its stem reaching down into the staff.
    if (s === 2 && kind === "staves") {
      const x = x0 + px(400)
      const cy = top - space * 4.5
      ellipse(c, music, x, cy, px(6), px(4.5))
      for (let l = 1; l <= 4; l++) rect(c, music, x - px(10), top - l * space, px(20), lineThick)
      rect(c, music, x - px(6), Math.round(cy), lineThick, Math.round(top + space * 2 - cy))
    }
  }
  return sheet
}

/** Rotate a sheet about its centre by any angle (nearest pixel). The canvas
 *  keeps its size, so corners of a strongly rotated page are cut off. */
export function rotateSheet(sheet: SyntheticSheet, degrees: number, paper = 245): SyntheticSheet {
  const { width, height } = sheet
  const out: SyntheticSheet = {
    gray: new Uint8Array(width * height).fill(paper),
    music: new Uint8Array(width * height),
    text: new Uint8Array(width * height),
    width,
    height,
  }
  const rad = (degrees * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const cx = width / 2
  const cy = height / 2
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = Math.round(cos * (x - cx) + sin * (y - cy) + cx)
      const sy = Math.round(-sin * (x - cx) + cos * (y - cy) + cy)
      if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue
      const from = sy * width + sx
      const to = y * width + x
      out.gray[to] = sheet.gray[from]
      out.music[to] = sheet.music[from]
      out.text[to] = sheet.text[from]
    }
  }
  return out
}

/** Lay a sheet on its side (90° clockwise). */
export function sidewaysSheet(sheet: SyntheticSheet): SyntheticSheet {
  const { width, height } = sheet
  const turn = (data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(width * height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) out[x * height + (height - 1 - y)] = data[y * width + x]
    }
    return out
  }
  return { gray: turn(sheet.gray), music: turn(sheet.music), text: turn(sheet.text), width: height, height: width }
}
