import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Flex } from "@radix-ui/themes"
import { NoteSetCardView, type NoteSetCardViewProps } from "@/app/_components/note-set-card-view"
import { noteSetSearchText } from "@/lib/note-set-search"
import { NoteSetRowView, type NoteSetRowViewProps } from "@/app/_components/note-set-row-view"
import {
  NoSearchMatches,
  NoteSetSearchField,
  NoteSetSearchProvider,
  SearchableSection,
  StatusFilterChips,
} from "./note-set-search"
import type { FilterEntry } from "./status-filter"

export default { title: "Note Set Search" } satisfies Meta

const card = (id: string, title: string, arranger: string, composer: string | null = null): NoteSetCardViewProps => ({
  id,
  title,
  composer: composer ? [composer] : null,
  lyricist: null,
  arranger: [arranger],
  recordingArtist: null,
  fileCount: 14,
  coverFileId: null,
  status: "voices_complete",
  statusDetail: "14 av 14 stemmer",
})

const working = [
  card("a", "Loch Lomond", "Ralph Ford"),
  card("b", "Ønskediktet", "Bjørn Østergaard"),
  card("c", "Sommarpsalm", "Ralph Ford", "Waldemar Åhlén"),
]
const published = [card("d", "Gabriellas sång", "Stefan Nilsson"), card("e", "Fly me to the moon", "Sammy Nestico")]
const all = [...working, ...published]
const texts = Object.fromEntries(all.map((s) => [s.id, noteSetSearchText(s)]))
const items = (sets: NoteSetCardViewProps[]) => sets.map((s) => ({ id: s.id, node: <NoteSetCardView {...s} /> }))

/** The home page's groups under the search box. Type "ford" or "ostergaard". */
export const HomePage: StoryFn = () => (
  <NoteSetSearchProvider texts={texts}>
    <Flex direction="column" gap="8">
      <NoteSetSearchField />
      <NoSearchMatches ids={all.map((s) => s.id)} />
      <SearchableSection
        layout="grid"
        heading={{ title: "I arbeid", description: "Ikke lastet opp til Styreportalen ennå" }}
        items={items(working)}
      />
      <SearchableSection
        layout="grid"
        heading={{ title: "Publisert", description: "Lastet opp til Styreportalen", done: true }}
        items={items(published)}
      />
    </Flex>
  </NoteSetSearchProvider>
)

const row = (
  id: string,
  title: string,
  status: NoteSetRowViewProps["status"],
  found: number,
  total: number,
): NoteSetRowViewProps => ({
  id,
  title,
  composer: null,
  lyricist: null,
  arranger: ["Ralph Ford"],
  recordingArtist: null,
  fileCount: total + 2,
  coverFileId: null,
  status,
  statusDetail: null,
  voicesFound: found,
  voicesTotal: total,
})

const rows: NoteSetRowViewProps[] = [
  row("r1", "Libertango", "processing", 0, 0),
  row("r2", "Carol of the Bells", "voices_complete", 22, 22),
  row("r3", "A Christmas Suite", "missing_voices", 16, 18),
  row("r4", "Home Alone", "approved", 18, 18),
  row("r5", "Bohemian Rhapsody", "synced", 26, 26),
  row("r6", "Gabriellas sång", "synced", 14, 14),
]
const rowTexts = Object.fromEntries(rows.map((r) => [r.id, noteSetSearchText(r)]))
const rowEntries: Record<string, FilterEntry> = Object.fromEntries(
  rows.map((r) => [r.id, { review: false, status: r.status }]),
)

/** The home page's one list with the filter chips: the chips count the stages, a click shows one. */
export const ListWithChips: StoryFn = () => (
  <NoteSetSearchProvider texts={rowTexts} entries={{ ...rowEntries, rv: { review: true, status: "voices_complete" } }}>
    <Flex direction="column" gap="6" p="4">
      <Flex direction="column" gap="3">
        <NoteSetSearchField />
        <StatusFilterChips />
      </Flex>
      <NoSearchMatches ids={[...rows.map((r) => r.id), "rv"]} />
      <SearchableSection layout="rows" items={rows.map((r) => ({ id: r.id, node: <NoteSetRowView {...r} /> }))} />
    </Flex>
  </NoteSetSearchProvider>
)
