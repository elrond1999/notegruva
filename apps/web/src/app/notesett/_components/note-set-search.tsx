"use client"

import { Button, Flex, IconButton, Text, TextField } from "@radix-ui/themes"
import { createContext, Fragment, useContext, useEffect, useState, type ReactNode } from "react"
import { matchesSearch } from "@/lib/note-set-search"
import { loadSavedFilter, loadSavedQuery, saveFilter, saveQuery, tabStorage } from "./search-memory"
import {
  filterChips,
  matchesFilter,
  parseStatusFilter,
  restoredFilter,
  type FilterEntry,
  type StatusFilter,
} from "./status-filter"
import { SectionHeading } from "./section-heading"
import { useNoteSetSort } from "./note-set-sort"

type NoteSetSearchState = {
  query: string
  setQuery: (query: string) => void
  filter: StatusFilter
  setFilter: (filter: StatusFilter) => void
  /** What the filter chips know per set (status-filter.ts). */
  entries: Readonly<Record<string, FilterEntry>>
  /** Whether the set shows under the current query and filter; true for an unknown id. */
  matches: (id: string) => boolean
  /** Whether the set matches the query alone, for the chips' counts. */
  matchesQuery: (id: string) => boolean
}

const NoteSetSearchContext = createContext<NoteSetSearchState | null>(null)

const NO_ENTRIES: Readonly<Record<string, FilterEntry>> = {}

/**
 * The home page's search and filter chips over its note sets. The server
 * hands over each set's search text (`noteSetSearchText`) and stage
 * (`entries`), and the browser filters on every keystroke and click, so
 * neither needs a round trip. Both are kept across the page's auto-refresh,
 * and for this tab (search-memory.ts), so they are still there when the
 * director comes back from a set's page.
 */
export function NoteSetSearchProvider({
  texts,
  entries = NO_ENTRIES,
  children,
}: {
  texts: Record<string, string>
  entries?: Readonly<Record<string, FilterEntry>>
  children: ReactNode
}) {
  const [query, setQueryState] = useState("")
  const [filter, setFilterState] = useState<StatusFilter>("all")
  // Read after mount: the server has no storage, and the first render must
  // match what it sent.
  useEffect(() => {
    const store = tabStorage()
    const saved = loadSavedQuery(store)
    if (saved) setQueryState(saved)
    setFilterState(restoredFilter(entries, parseStatusFilter(loadSavedFilter(store))))
    // Only on mount: a refresh that moves sets on keeps the picked chip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const setQuery = (next: string) => {
    setQueryState(next)
    saveQuery(tabStorage(), next)
  }
  const setFilter = (next: StatusFilter) => {
    setFilterState(next)
    saveFilter(tabStorage(), next)
  }
  const matchesQuery = (id: string) => {
    const text = texts[id]
    return text === undefined || matchesSearch(text, query)
  }
  const matches = (id: string) => matchesQuery(id) && matchesFilter(entries[id], filter)
  return (
    <NoteSetSearchContext.Provider value={{ query, setQuery, filter, setFilter, entries, matches, matchesQuery }}>
      {children}
    </NoteSetSearchContext.Provider>
  )
}

/** The search state, or null outside a provider. */
export function useNoteSetSearch(): NoteSetSearchState | null {
  return useContext(NoteSetSearchContext)
}

function MagnifierIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden>
      <circle cx="6.5" cy="6.5" r="4.5" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10 10L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

/** The search box. Escape or the cross clears it. */
export function NoteSetSearchField() {
  const search = useNoteSetSearch()
  if (!search) return null
  const { query, setQuery } = search
  return (
    <TextField.Root
      size="3"
      type="search"
      placeholder="Søk etter tittel, komponist eller arrangør"
      aria-label="Søk i notesett"
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Escape") setQuery("")
      }}
      style={{ maxWidth: 480 }}
    >
      <TextField.Slot>
        <MagnifierIcon />
      </TextField.Slot>
      {query && (
        <TextField.Slot>
          <IconButton size="1" variant="ghost" color="gray" aria-label="Tøm søket" onClick={() => setQuery("")}>
            ✕
          </IconButton>
        </TextField.Slot>
      )}
    </TextField.Root>
  )
}

/**
 * One group of sets on the home page, filtered by the search. The heading
 * counts the sets that match; a group with no match is left out while a
 * query is typed.
 */
export function SearchableSection({
  heading,
  items,
  layout,
}: {
  heading?: { title: string; description: string; done?: boolean }
  items: { id: string; node: ReactNode }[]
  layout: "grid" | "list" | "rows"
}) {
  const search = useNoteSetSearch()
  const sort = useNoteSetSort()
  const matching = search ? items.filter((item) => search.matches(item.id)) : items
  // Rows follow the order picked with the sort chips (note-set-sort.tsx).
  const byId = new Map(matching.map((item) => [item.id, item]))
  const shown =
    layout === "rows" && sort
      ? sort.order(matching.map((item) => item.id)).flatMap((id) => byId.get(id) ?? [])
      : matching
  if (shown.length === 0) return null
  const nodes = shown.map((item) => <Fragment key={item.id}>{item.node}</Fragment>)
  return (
    <Flex direction="column" gap="4">
      {heading && <SectionHeading {...heading} count={shown.length} />}
      {layout === "grid" ? (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
            gap: "var(--space-5) var(--space-5)",
          }}
        >
          {nodes}
        </div>
      ) : layout === "rows" ? (
        <div className="set-rows">{nodes}</div>
      ) : (
        nodes
      )}
    </Flex>
  )
}

/**
 * The filter chips under the search: *Alle*, *Trenger tilsyn* and one per
 * stage with sets, each with its count (status-filter.ts). They are the
 * page's overview of where the sets stand, and a click shows only that
 * stage; a second click, or *Alle*, shows everything again.
 */
export function StatusFilterChips() {
  const search = useNoteSetSearch()
  if (!search) return null
  const ids = Object.keys(search.entries).filter((id) => search.matchesQuery(id))
  const chips = filterChips(search.entries, ids, search.filter)
  if (chips.length <= 1) return null
  return (
    <Flex gap="2" wrap="wrap" role="group" aria-label="Vis notesett etter status">
      {chips.map((chip) => {
        const on = chip.key === search.filter
        return (
          <Button
            key={chip.key}
            size="1"
            radius="full"
            variant="soft"
            color={chip.color}
            // The picked chip keeps its own colour and gets a thin ring along
            // its inner edge, so it stands out from the rest without reading as
            // another kind of button. One line and no gap: a ring outside a gap
            // draws two small curves, which look jagged on a screen that is not Retina.
            style={on ? { boxShadow: "inset 0 0 0 1px var(--accent-11)", fontWeight: 600 } : undefined}
            aria-pressed={on}
            title={chip.hint ?? undefined}
            onClick={() => search.setFilter(on && chip.key !== "all" ? "all" : chip.key)}
          >
            {chip.label}
            <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{chip.count}</span>
          </Button>
        )
      })}
    </Flex>
  )
}

/** The line shown when the search (and the picked chip) leave no set. */
export function NoSearchMatches({ ids }: { ids: string[] }) {
  const search = useNoteSetSearch()
  if (!search || ids.some((id) => search.matches(id))) return null
  const query = search.query.trim()
  if (!query && search.filter === "all") return null
  return (
    <Flex direction="column" align="center" gap="2" py="8">
      <Text size="3" color="gray" style={{ fontStyle: "italic" }}>
        {query ? `Ingen notesett passer «${query}».` : "Ingen notesett her nå."}
      </Text>
      {search.filter !== "all" && (
        <Button size="1" variant="soft" color="gray" onClick={() => search.setFilter("all")}>
          Vis alle
        </Button>
      )}
    </Flex>
  )
}
