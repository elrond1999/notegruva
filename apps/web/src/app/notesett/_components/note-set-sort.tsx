"use client"

import { SegmentedControl } from "@radix-ui/themes"
import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import {
  DEFAULT_NOTE_SET_SORT,
  NOTE_SET_SORT_KEYS,
  NOTE_SET_SORT_LABEL,
  parseNoteSetSortKey,
  sortNoteSetIds,
  type NoteSetRankInput,
  type NoteSetSortKey,
} from "@/lib/note-set-ranking"

type NoteSetSortState = {
  key: NoteSetSortKey
  setKey: (key: NoteSetSortKey) => void
  /** The ids in the chosen order (lib/note-set-ranking.ts). */
  order: (ids: readonly string[]) => string[]
}

const NoteSetSortContext = createContext<NoteSetSortState | null>(null)

/** Per browser: the director's last pick. */
const STORAGE_KEY = "notegruva.home-sort"

/**
 * The order of the home page rows. The server hands over what the order
 * needs per set, and the browser re-sorts on a chip click with no round trip.
 * The pick is remembered in this browser only.
 */
export function NoteSetSortProvider({
  ranks,
  children,
}: {
  ranks: Record<string, NoteSetRankInput>
  children: ReactNode
}) {
  const [key, setKeyState] = useState<NoteSetSortKey>(DEFAULT_NOTE_SET_SORT)
  useEffect(() => {
    try {
      setKeyState(parseNoteSetSortKey(window.localStorage.getItem(STORAGE_KEY)))
    } catch {
      // Storage blocked: keep the default.
    }
  }, [])
  const setKey = (next: NoteSetSortKey) => {
    setKeyState(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Storage blocked: the pick lasts until reload.
    }
  }
  const order = (ids: readonly string[]) => sortNoteSetIds(ids, ranks, key)
  return <NoteSetSortContext.Provider value={{ key, setKey, order }}>{children}</NoteSetSortContext.Provider>
}

/** The sort state, or null outside a provider. */
export function useNoteSetSort(): NoteSetSortState | null {
  return useContext(NoteSetSortContext)
}

/** The chips that pick the order. */
export function NoteSetSortChips() {
  const sort = useNoteSetSort()
  if (!sort) return null
  return (
    <SegmentedControl.Root
      size="1"
      value={sort.key}
      onValueChange={(v) => sort.setKey(parseNoteSetSortKey(v))}
      aria-label="Sorter notesett"
    >
      {NOTE_SET_SORT_KEYS.map((k) => (
        <SegmentedControl.Item key={k} value={k}>
          {NOTE_SET_SORT_LABEL[k]}
        </SegmentedControl.Item>
      ))}
    </SegmentedControl.Root>
  )
}
