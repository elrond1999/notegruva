/**
 * Where the page's left edge is inside the lightbox's frame. The voice name
 * above the page starts there, because a part prints its name in its top left
 * corner: the reviewer compares the two without moving their eyes across the
 * screen (docs/spec.md, *Page review*).
 */

export interface Box {
  width: number
  height: number
}

/** Height over width of an upright A4 sheet, the shape of most parts. */
const A4_UPRIGHT = Math.SQRT2

/**
 * How far in from the left of `box` a page that is shown whole and centred in
 * it starts. `imageWidth` is the width the image is drawn at; 0 while it has
 * not loaded, and then the page is taken to be an upright A4 sheet.
 */
export function pageEdgeInset(box: Box, imageWidth: number): number {
  if (box.width <= 0) return 0
  const drawn = imageWidth > 0 ? imageWidth : Math.max(0, box.height) / A4_UPRIGHT
  return Math.max(0, Math.round((box.width - Math.min(drawn, box.width)) / 2))
}

/**
 * The size an image of `natural` size is drawn at to fill `box` whole: as large
 * as fits, smaller or larger than its own pixels. The full image is drawn at
 * this size, the same size the preview before it fills, so the page does not
 * change size when the full image arrives.
 */
export function containSize(box: Box, natural: Box): Box | null {
  if (box.width <= 0 || box.height <= 0 || natural.width <= 0 || natural.height <= 0) {
    return null
  }
  const scale = Math.min(box.width / natural.width, box.height / natural.height)
  return {
    width: Math.round(natural.width * scale),
    height: Math.round(natural.height * scale),
  }
}

/**
 * The inset to show after a new reading. A reading taken before the image has
 * loaded is a guess, so it only counts while there is nothing better: the last
 * page's inset stays until the new page's image is in, and the name does not
 * jump on every page turn.
 */
export function nextPageEdgeInset(
  current: number | null,
  reading: { inset: number; loaded: boolean },
): number {
  return reading.loaded || current === null ? reading.inset : current
}

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

/** The mark that points at the page's printed name: a small arrowhead. */
export const NAME_MARK_SIZE = { width: 11, height: 15 } as const
/** Room between the mark and the page's edge. */
const NAME_MARK_GAP = 4

/**
 * Where the mark for the page's printed name goes (lib/printed-name.ts says
 * how far down the page the name is, and on which side). `sheet` is the page
 * as drawn inside a box `boxWidth` wide. The mark stands in the margin beside
 * the page, level with the name, so it never covers the page. A page that
 * fills the box has no margin: there the mark goes just inside the page's
 * edge, over the paper's own margin.
 */
export function nameMarkPlace(
  sheet: Rect,
  boxWidth: number,
  mark: { yFrac: number; side: "left" | "right" },
): { left: number; top: number; inside: boolean } {
  const { width, height } = NAME_MARK_SIZE
  const level = sheet.top + mark.yFrac * sheet.height - height / 2
  const top = Math.round(Math.min(Math.max(level, sheet.top), Math.max(sheet.top, sheet.top + sheet.height - height)))
  const sheetEnd = sheet.left + sheet.width
  const room = mark.side === "left" ? sheet.left : boxWidth - sheetEnd
  const inside = room < width + 2 * NAME_MARK_GAP
  const left =
    mark.side === "left"
      ? inside
        ? sheet.left + NAME_MARK_GAP
        : sheet.left - NAME_MARK_GAP - width
      : inside
        ? sheetEnd - NAME_MARK_GAP - width
        : sheetEnd + NAME_MARK_GAP
  return { left: Math.round(left), top, inside }
}
