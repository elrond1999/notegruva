/**
 * Ticking pages from inside the lightbox (docs/use-cases.md, UC-7): the
 * staging area passes its selection in, so the reviewer can step through
 * the pages, tick the ones that belong together, and act on them all at
 * once. The tick in the lightbox and the tick on the grid are the same
 * state; the lightbox only reads and toggles it.
 */

/** What the host hands the lightbox. Without it the lightbox has no tick. */
export interface LightboxSelection {
  isSelected: (pageId: string) => boolean
  toggle: (pageId: string) => void
  /** How many pages are ticked, on screen or not. */
  count: number
  /** "Legg i notesett…" for the ticked pages, opened over the lightbox. */
  onMoveSelected?: () => void
}

/** The part of a key event the rule reads (a DOM or a React event). */
export interface SelectKeyEvent {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
}

/**
 * The key that ticks the page on screen: Space, as in the grid
 * (use-multi-select.ts), so one key ticks everywhere. It is printed on the
 * tick (`SELECT_KEY_LABEL`). With Cmd, Ctrl or Alt it is someone else's
 * shortcut.
 */
export function isSelectKey(e: SelectKeyEvent): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return false
  return e.key === " "
}

/** The select key as printed on the button and in the key line. */
export const SELECT_KEY_LABEL = "Mellomrom"

/** "3 valgt", for the lightbox's header. */
export function selectedCountText(count: number): string {
  return `${count} valgt`
}
