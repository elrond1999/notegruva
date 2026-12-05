"use client"

import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react"
import {
  extendSelection,
  neighborInDirection,
  presentSelection,
  toggleSelection,
  type ItemBox,
} from "./multi-select-model"
import { keyDirection } from "./direction-keys"

/**
 * The one way the product selects several things at once (docs/spec.md,
 * *Selecting several things*): note set cards on the home page, pages in a
 * set's gallery, pages in the staging area. It follows what photo and mail
 * apps do, so nothing has to be learned:
 *
 * - A tick box on each item (shown on hover and focus by the host). Clicking
 *   it ticks the item; shift-click ticks (or unticks) the run from the last
 *   item clicked, in page order.
 * - While anything is ticked, a click anywhere on an item ticks it instead
 *   of opening it. Cmd/Ctrl-click ticks without opening at any time.
 * - Keys, with focus in the grid: arrows move focus (up and down by screen
 *   position, across grids too), and W A S D move like the arrows
 *   (direction-keys.ts). Space ticks the focused item (Shift+Space ticks the
 *   run), Shift with a move key ticks as it moves, Enter opens (or ticks
 *   while ticking), Cmd/Ctrl+A ticks all, Escape unticks all, Home and End
 *   jump to the ends.
 *
 * `ids` are the items on the page, in page order; only those count, so a
 * ticked item that left the page (moved, deleted, filtered out) is never
 * acted on. The pure rules live in multi-select-model.ts.
 */

export interface MultiSelectOptions {
  /** The selectable items on the page, in page order. */
  ids: readonly string[]
  /** A plain click or Enter while nothing is ticked: open the item. Without
   *  it, a click always ticks. */
  onOpen?: (id: string) => void
  /** Controlled use: the host holds the ticked ids (its bar acts on them,
   *  and it clears them after a move). Without these the hook holds them. */
  value?: ReadonlySet<string>
  onChange?: (next: ReadonlySet<string>) => void
}

export interface MultiSelect {
  /** The ticked ids that are still on the page. */
  selected: ReadonlySet<string>
  count: number
  /** Something is ticked: clicks tick instead of open. */
  selecting: boolean
  isSelected: (id: string) => boolean
  /** Tick or untick one item; `range` spreads the last-clicked item's state
   *  over the run between them. */
  toggle: (id: string, opts?: { range?: boolean }) => void
  /** Replace the selection (a suggestion pre-ticks pages, for example). */
  set: (ids: Iterable<string>) => void
  selectAll: () => void
  clear: () => void
  /** The key handling alone, for a host whose items are not options (the
   *  home page's cards hold links). */
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void
  /** Spread on the element around the items: the key handling and ARIA. */
  containerProps: {
    role: "listbox"
    "aria-multiselectable": true
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => void
  }
  /** Spread on each item's outer element: focus, click, ARIA. */
  itemProps: (id: string) => {
    ref: (el: HTMLElement | null) => void
    role: "option"
    "aria-selected": boolean
    tabIndex: number
    "data-multi-select-id": string
    onClick: (e: MouseEvent<HTMLElement>) => void
    onMouseDown: (e: MouseEvent<HTMLElement>) => void
    onFocus: () => void
  }
  /** Spread on the item's tick box. */
  checkboxProps: (id: string) => {
    checked: boolean
    onClick: (e: MouseEvent<HTMLElement>) => void
    onMouseDown: (e: MouseEvent<HTMLElement>) => void
  }
}

/** What a tile spreads on itself and on its tick box. */
export type MultiSelectItemProps = ReturnType<MultiSelect["itemProps"]>
export type MultiSelectCheckboxProps = ReturnType<MultiSelect["checkboxProps"]>

// A shift-click would otherwise also select the text between the items.
function keepTextSelection(e: MouseEvent<HTMLElement>) {
  if (e.shiftKey) e.preventDefault()
}

export function useMultiSelect({ ids, onOpen, value, onChange }: MultiSelectOptions): MultiSelect {
  const [own, setOwn] = useState<ReadonlySet<string>>(new Set())
  const raw = value ?? own
  // The latest value, for updates computed from it between renders.
  const rawRef = useRef(raw)
  rawRef.current = raw
  const setRaw = useCallback(
    (next: ReadonlySet<string> | ((prev: ReadonlySet<string>) => ReadonlySet<string>)) => {
      const resolved = typeof next === "function" ? next(rawRef.current) : next
      rawRef.current = resolved
      if (onChange) onChange(resolved)
      else setOwn(resolved)
    },
    [onChange],
  )
  // The item clicked (or ticked by key) last: the other end of a range.
  const anchor = useRef<string | null>(null)
  // The item that takes Tab focus into the grid (roving tab index).
  const [focusId, setFocusId] = useState<string | null>(null)
  const elements = useRef(new Map<string, HTMLElement>())

  const selected = useMemo(() => presentSelection(raw, ids), [raw, ids])
  const selecting = selected.size > 0

  const toggle = useCallback(
    (id: string, opts?: { range?: boolean }) => {
      const from = anchor.current
      anchor.current = id
      setRaw((prev) => toggleSelection(presentSelection(prev, ids), ids, from, id, opts?.range ?? false))
    },
    [ids, setRaw],
  )
  const set = useCallback(
    (next: Iterable<string>) => {
      anchor.current = null
      setRaw(new Set(next))
    },
    [setRaw],
  )
  const selectAll = useCallback(() => setRaw(new Set(ids)), [ids, setRaw])
  const clear = useCallback(() => {
    anchor.current = null
    setRaw(new Set())
  }, [setRaw])

  const focusItem = useCallback((id: string) => {
    setFocusId(id)
    const el = elements.current.get(id)
    el?.focus()
    el?.scrollIntoView({ block: "nearest" })
  }, [])

  const focusedId = useCallback((target: EventTarget | null): string | null => {
    const el = target instanceof HTMLElement ? target.closest("[data-multi-select-id]") : null
    return el?.getAttribute("data-multi-select-id") ?? null
  }, [])

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      // Typing in a field (the search box) keeps its own keys.
      const t = e.target
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault()
        selectAll()
        return
      }
      if (e.key === "Escape" && selecting) {
        e.preventDefault()
        clear()
        return
      }
      const current = focusedId(e.target)
      // Keys on a control inside an item (a link, a button) are its own.
      if (!current || e.target !== elements.current.get(current)) return

      const dir = keyDirection(e)
      let next: string | null = null
      if (dir) {
        const boxes: ItemBox[] = ids.flatMap((id) => {
          const el = elements.current.get(id)
          if (!el) return []
          const r = el.getBoundingClientRect()
          return [{ id, left: r.left, top: r.top, width: r.width, height: r.height }]
        })
        next = neighborInDirection(boxes, current, dir)
      } else if (e.key === "Home") next = ids[0] ?? null
      else if (e.key === "End") next = ids[ids.length - 1] ?? null

      if (dir || e.key === "Home" || e.key === "End") {
        e.preventDefault()
        if (!next) return
        if (e.shiftKey) {
          const from = anchor.current ?? current
          anchor.current = from
          setRaw((prev) => extendSelection(presentSelection(prev, ids), ids, from, next))
        }
        focusItem(next)
        return
      }
      if (e.key === " ") {
        e.preventDefault()
        toggle(current, { range: e.shiftKey })
        return
      }
      if (e.key === "Enter") {
        e.preventDefault()
        if (!selecting && onOpen) onOpen(current)
        else toggle(current)
      }
    },
    [clear, focusItem, focusedId, ids, onOpen, selectAll, selecting, setRaw, toggle],
  )

  const tabStop = focusId !== null && ids.includes(focusId) ? focusId : (ids[0] ?? null)

  const itemProps = useCallback(
    (id: string) => ({
      ref: (el: HTMLElement | null) => {
        if (el) elements.current.set(id, el)
        else elements.current.delete(id)
      },
      role: "option" as const,
      "aria-selected": selected.has(id),
      tabIndex: id === tabStop ? 0 : -1,
      "data-multi-select-id": id,
      onClick: (e: MouseEvent<HTMLElement>) => {
        // Keys go on from the item clicked (a shift-click's mouse-down keeps
        // the text selection off and with it the focus, so focus it here).
        setFocusId(id)
        e.currentTarget.focus({ preventScroll: true })
        if (selecting || e.shiftKey || e.metaKey || e.ctrlKey || !onOpen) {
          toggle(id, { range: e.shiftKey })
        } else {
          anchor.current = id
          onOpen(id)
        }
      },
      onMouseDown: keepTextSelection,
      onFocus: () => setFocusId(id),
    }),
    [onOpen, selected, selecting, tabStop, toggle],
  )

  const checkboxProps = useCallback(
    (id: string) => ({
      checked: selected.has(id),
      onClick: (e: MouseEvent<HTMLElement>) => {
        // The item's own click would toggle a second time.
        e.stopPropagation()
        // Focus the item, not the box, so the arrow keys work from here.
        setFocusId(id)
        elements.current.get(id)?.focus({ preventScroll: true })
        toggle(id, { range: e.shiftKey })
      },
      onMouseDown: keepTextSelection,
    }),
    [selected, toggle],
  )

  return {
    selected,
    count: selected.size,
    selecting,
    isSelected: (id: string) => selected.has(id),
    toggle,
    set,
    selectAll,
    clear,
    onKeyDown,
    containerProps: { role: "listbox", "aria-multiselectable": true, onKeyDown },
    itemProps,
    checkboxProps,
  }
}
