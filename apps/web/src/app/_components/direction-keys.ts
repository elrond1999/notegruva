import type { Direction } from "./multi-select-model"

/**
 * The keys that move in a direction: the arrows, and W A S D, so the left
 * hand can move while the right one stays on Enter or the mouse. One rule
 * for the page grids (use-multi-select.ts) and the page view (lightbox.tsx).
 */

const ARROWS: Record<string, Direction> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
}

const LETTERS: Record<string, Direction> = {
  w: "up",
  a: "left",
  s: "down",
  d: "right",
}

/** The part of a key event the rule reads (a DOM or a React event). */
export interface DirectionKeyEvent {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
}

/**
 * The direction `e` moves in, or null when it is not a move key. A letter
 * held with Cmd, Ctrl or Alt is a shortcut of the browser or the page
 * (Cmd+A ticks everything, Cmd+W closes the tab), never a move; Shift is
 * fine, so Caps Lock and Shift+W (tick while moving) work. `letters: false`
 * leaves W A S D out, where a letter may be meant for a search field.
 */
export function keyDirection(e: DirectionKeyEvent, opts?: { letters?: boolean }): Direction | null {
  const arrow = ARROWS[e.key]
  if (arrow) return arrow
  if (opts?.letters === false || e.metaKey || e.ctrlKey || e.altKey) return null
  return LETTERS[e.key.toLowerCase()] ?? null
}
