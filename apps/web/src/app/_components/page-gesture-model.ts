/**
 * The rules of touch gestures on the lightbox's big page image: when a drag
 * counts as a swipe, when a swipe turns the page, and how far a zoomed page may
 * move. Pure, so vitest proves them; `page-gesture-stage.tsx` feeds it pointers.
 *
 * A zoom view maps a point q of the unzoomed page to `q * scale + (x, y)`, with
 * every coordinate measured from the centre of the box the page sits in.
 */

export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

export interface ZoomView {
  scale: number
  x: number
  y: number
}

export type SwipeAxis = "x" | "y"

export const NO_ZOOM: ZoomView = { scale: 1, x: 0, y: 0 }
export const MAX_SCALE = 5
/** A pinch may go this far below fit while the fingers are down, then springs back. */
export const MIN_LIVE_SCALE = 0.7
export const DOUBLE_TAP_SCALE = 2.5
/** Below this a finger is still resting, not moving. */
export const SWIPE_SLOP_PX = 10
export const DOUBLE_TAP_MS = 300
const DOUBLE_TAP_PX = 30
/** A swipe past this share of the page turns it. */
const SWIPE_DISTANCE_SHARE = 0.25
/** A flick this fast (px/ms) turns the page even when short. */
const SWIPE_FLICK_SPEED = 0.4
const SWIPE_FLICK_MIN_PX = 20

/** Which way a drag goes, once it is long enough to tell. Mostly sideways wins
 *  a tie, since turning the page is the common case. */
export function lockAxis(dx: number, dy: number, slop = SWIPE_SLOP_PX): SwipeAxis | null {
  if (Math.hypot(dx, dy) < slop) return null
  return Math.abs(dx) >= Math.abs(dy) ? "x" : "y"
}

/** How far the page follows the finger with nothing to turn to: less and less. */
export function rubberBand(delta: number, size: number): number {
  if (size <= 0) return 0
  const distance = Math.abs(delta)
  const moved = (size * 0.25 * distance) / (distance + size * 0.5)
  return Math.sign(delta) * moved
}

/** Whether a released swipe turns the page. A flick against the drag never does. */
export function swipeTurnsPage(delta: number, velocity: number, size: number): boolean {
  if (Math.abs(delta) >= size * SWIPE_DISTANCE_SHARE) return Math.sign(velocity) !== -Math.sign(delta) || Math.abs(velocity) < SWIPE_FLICK_SPEED
  return Math.abs(delta) >= SWIPE_FLICK_MIN_PX && Math.sign(velocity) === Math.sign(delta) && Math.abs(velocity) >= SWIPE_FLICK_SPEED
}

/** The size an image shows at when it fits inside the box. Never enlarged, the
 *  same as `max-width: 100%; max-height: 100%` on the `<img>`. */
export function fitContain(box: Size, natural: Size): Size {
  if (natural.width <= 0 || natural.height <= 0) return box
  const ratio = Math.min(box.width / natural.width, box.height / natural.height, 1)
  return { width: natural.width * ratio, height: natural.height * ratio }
}

/** Keep the zoomed page over the box: no gap on a side where it is bigger than
 *  the box, and centred on a side where it is smaller. */
export function clampView(view: ZoomView, box: Size, content: Size): ZoomView {
  const limitX = Math.max(0, (content.width * view.scale - box.width) / 2)
  const limitY = Math.max(0, (content.height * view.scale - box.height) / 2)
  return {
    scale: view.scale,
    x: Math.min(limitX, Math.max(-limitX, view.x)),
    y: Math.min(limitY, Math.max(-limitY, view.y)),
  }
}

/** Change the scale while the page point under `center` stays under it. */
export function zoomAround(view: ZoomView, scale: number, center: Point): ZoomView {
  const ratio = scale / view.scale
  return {
    scale,
    x: center.x - (center.x - view.x) * ratio,
    y: center.y - (center.y - view.y) * ratio,
  }
}

/** Where a view comes to rest when the fingers lift. */
export function settleView(view: ZoomView, box: Size, content: Size): ZoomView {
  const scale = Math.min(MAX_SCALE, Math.max(1, view.scale))
  if (scale < 1.02) return NO_ZOOM
  return clampView({ ...view, scale }, box, content)
}

/** Double tap: zoom in on the tapped spot, or back out to the whole page. */
export function doubleTapView(view: ZoomView, tap: Point, box: Size, content: Size): ZoomView {
  if (view.scale > 1.02) return NO_ZOOM
  return clampView(zoomAround(NO_ZOOM, DOUBLE_TAP_SCALE, tap), box, content)
}

export interface Tap extends Point {
  at: number
}

export function isDoubleTap(previous: Tap | null, tap: Tap): boolean {
  if (!previous) return false
  return tap.at - previous.at <= DOUBLE_TAP_MS && Math.hypot(tap.x - previous.x, tap.y - previous.y) <= DOUBLE_TAP_PX
}
