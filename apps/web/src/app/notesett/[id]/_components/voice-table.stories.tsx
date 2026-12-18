import { useState } from "react"
import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button, Flex } from "@radix-ui/themes"
import { PageThumbnail } from "@/app/_components/page-thumbnail"
import type { AssignedInstrument, PageEntry } from "@/app/_components/types"
import { countPageReview } from "@/lib/page-verdict"
import { headingWithoutPart, splitVoiceHeading } from "@/lib/voice-heading"
import { voiceNameId, type VoiceNames } from "@/lib/voice-names"
import { findSameSetVoices, suggestLibraryNames, voiceMeant } from "@/lib/voice-similar"
import { countVoiceFilters, rowMatchesFilter, type VoiceFilter } from "./voice-filter"
import { VoiceFilterBar } from "./voice-filter-bar"
import { VOICE_THUMB_WIDTH, VoiceTable, VoiceTableGroup, VoiceTableRow } from "./voice-table"
import { computeVoiceValidationSummary, voiceRowPages, type ExpectedInstrument } from "./voice-validation-summary"

export default { title: "Voice Table" } satisfies Meta

type Verdict = "approved" | "rescan" | null

interface Spec {
  name: string
  key: string
  voice: number
  /** One entry per page: its verdict. Empty = a missing voice. */
  pages: Verdict[]
  raw?: string
}

const STAMP = "2026-11-01T10:00:00Z"

// A band set shaped like the one in the director's screenshot: many voices
// flagged for a new scan, one missing, a few approved.
const SPECS: Spec[] = [
  { name: "flute", key: "C", voice: 1, pages: ["approved", "rescan", "rescan"] },
  { name: "oboe", key: "", voice: 1, pages: ["rescan", "rescan"], raw: "Oboe Solo" },
  { name: "oboe", key: "", voice: 2, pages: ["rescan"] },
  { name: "clarinet", key: "Bb", voice: 0, pages: [], raw: "Clarinet Solo" },
  { name: "clarinet", key: "Bb", voice: 1, pages: ["approved", "approved"] },
  { name: "clarinet", key: "Bb", voice: 2, pages: ["rescan", null] },
  { name: "bass clarinet", key: "Bb", voice: 1, pages: [null, null] },
  { name: "alto sax", key: "Eb", voice: 1, pages: ["approved", "approved"] },
  { name: "tenor sax", key: "Bb", voice: 1, pages: [null] },
  { name: "trumpet", key: "Bb", voice: 1, pages: ["approved", null, null] },
  { name: "horn", key: "F", voice: 1, pages: ["rescan", "rescan"] },
  { name: "trombone", key: "", voice: 1, pages: [null, null] },
  { name: "tuba", key: "", voice: 1, pages: ["approved"] },
  { name: "timpani", key: "", voice: 1, pages: [null] },
  {
    name: "mallet percussion",
    key: "",
    voice: 1,
    pages: [null],
    raw: "Mallet Percussion (Marimba, Optional Xylophone, Chimes, Optional Bells)",
  },
  {
    name: "percussion",
    key: "",
    voice: 1,
    pages: [null, null, null],
    raw: "Percussion I (Snare Drum, Bass Drum, Hi-Hat Cymbal)",
  },
  { name: "percussion", key: "", voice: 2, pages: [null], raw: "Percussion II (Suspended Cymbal, Triangle, Cabasa)" },
  { name: "vocal", key: "", voice: 1, pages: [], raw: "Opt. SATB Choir" },
]

// Voices a person made with "Ny stemme": one with pages, one still empty.
const HAND_MADE: ExpectedInstrument[] = [
  { name: "bass line reinforcement", key: "", voice: 1, label: "Bass Line Reinforcement", group: "tuba-bass", source: "manual" },
  { name: "flex part 3", key: "", voice: 1, label: "Flex Part 3", group: "annet", source: "manual" },
]

/** A score of four pages: two approved, two not looked at. */
function scorePages(): PageEntry[] {
  return [1, 2, 3, 4].map((i) => ({
    id: `score${i}`,
    name: `Partitur, side ${i}`,
    jobId: "story",
    cleanStatus: "done",
    activeStage: null,
    sortOrder: i,
    pageCategory: "score",
    assignedInstrument: null,
    pageApprovedAt: i <= 2 ? STAMP : null,
  }))
}

function buildSummary(handMade = false, noOverview = false, score: "none" | "with-parts" | "only" = "none") {
  let n = 0
  const expected: ExpectedInstrument[] = [
    ...SPECS.map((s): ExpectedInstrument => ({
      name: s.name,
      key: s.key,
      voice: s.voice,
      raw: s.raw,
      source: "overview",
    })),
    ...(handMade ? HAND_MADE : []),
  ]
  const handMadePages: PageEntry[] = handMade
    ? [1, 2].map((i) => ({
        id: `blr${i}`,
        name: `Bass Line Reinforcement, side ${i}`,
        jobId: "story",
        cleanStatus: "done",
        activeStage: null,
        pageCategory: "instrument",
        assignedInstrument: { ...HAND_MADE[0], pageIndex: i },
      }))
    : []
  const partPages: PageEntry[] = SPECS.flatMap((s) =>
    s.pages.map((verdict, i) => {
      n++
      return {
        id: `p${n}`,
        name: `${s.name} ${s.voice}, side ${i + 1}`,
        jobId: "story",
        cleanStatus: "done",
        activeStage: null,
        pageCategory: "instrument",
        assignedInstrument: { name: s.name, key: s.key, voice: s.voice, pageIndex: i + 1 },
        rescanRequestedAt: verdict === "rescan" ? STAMP : null,
        pageApprovedAt: verdict === "approved" ? STAMP : null,
      } satisfies PageEntry
    }),
  )
  const pages = [
    ...(score === "only" ? [] : [...partPages, ...handMadePages]),
    ...(score === "none" ? [] : scorePages()),
  ]
  return { summary: computeVoiceValidationSummary(noOverview ? null : expected, pages), pages }
}

/** A flex set: numbered parts, each a sheet for several instruments. Part 4 has
 *  no sheet, and the drums have no part. */
const FLEX_VOICES: AssignedInstrument[] = [
  { name: "flute", key: "C", voice: 1, part: "1" },
  { name: "trumpet", key: "Bb", voice: 1, part: "1" },
  { name: "clarinet", key: "Bb", voice: 1, part: "2" },
  { name: "horn", key: "F", voice: 1, part: "3" },
  { name: "trombone+baritone", key: "C", voice: 1, part: "3", label: "Trombone / Baritone" },
  { name: "part 5", key: "Eb", voice: 1, part: "5", label: "Part 5 in Eb" },
  { name: "tuba", key: "", voice: 1, part: "5" },
  { name: "trumpet", key: "Bb", voice: 1, part: "super" },
  { name: "drum set", key: "", voice: 1 },
]

function buildFlexSummary() {
  const pages = FLEX_VOICES.map((inst, i): PageEntry => ({
    id: `flex${i}`,
    name: `Side ${i + 1}`,
    jobId: "story",
    cleanStatus: "done",
    activeStage: null,
    sortOrder: i,
    pageCategory: "instrument",
    assignedInstrument: inst,
  }))
  return computeVoiceValidationSummary(FLEX_VOICES.map((v) => ({ ...v, source: "scan-only" })), pages)
}

/** A song book ("18 Christmas Songs"): 18 numbered songs on 11 pages for
 *  every part. The flute was scanned with 1 page. */
function buildSongBookSummary() {
  const book = [[1, 2], [3, 4], [5], [6, 7], [8], [9, 10], [11], [12, 13], [14, 15], [16], [17, 18]]
  const voices: Array<{ inst: AssignedInstrument; pages: number[][] }> = [
    { inst: { name: "flute", key: "C", voice: 1 }, pages: [[17, 18]] },
    { inst: { name: "clarinet", key: "Bb", voice: 1 }, pages: book },
    { inst: { name: "trumpet", key: "Bb", voice: 1 }, pages: book },
  ]
  const pages = voices.flatMap(({ inst, pages: songs }) =>
    songs.map((s, i): PageEntry => ({
      id: `${inst.name}${i}`,
      name: `${inst.name}, side ${i + 1}`,
      jobId: "story",
      cleanStatus: "done",
      activeStage: null,
      sortOrder: i,
      pageCategory: "instrument",
      assignedInstrument: inst,
      analysis: {
        orientation: 0,
        skewDeg: 0,
        isBlank: false,
        crop: { left: 0, top: 0, width: 1, height: 1 },
        pageOrder: { songs: s, first: true },
      },
    })),
  )
  return computeVoiceValidationSummary(voices.map(({ inst }) => ({ ...inst, source: "scan-only" })), pages)
}

const noop = () => undefined

// What the org's other sets renamed, for the library suggestion.
const LIBRARY: VoiceNames[] = [
  { [voiceNameId({ name: "percussion", key: "", voice: 1 })]: "Slagverk 1" },
  { [voiceNameId({ name: "percussion", key: "", voice: 1 })]: "Slagverk 1" },
  { [voiceNameId({ name: "trumpet", key: "Bb", voice: 1 })]: "Trompet 1" },
]

function TableWithBar({
  initial = "all",
  initialNames = {},
  handMade = false,
  noOverview = false,
  score = "none",
  flex = false,
  songBook = false,
}: {
  /** A flex set, grouped by part. */
  flex?: boolean
  /** A song book with a voice that lacks songs. */
  songBook?: boolean
  /** A set with no overview page: the voices come from the pages alone. */
  noOverview?: boolean
  /** Score pages: none, next to the parts, or the score alone. */
  score?: "none" | "with-parts" | "only"
  /** Add two voices made with "Ny stemme". */
  handMade?: boolean
  initial?: VoiceFilter
  /** Row key → a member's rename, as `note_sets.voice_names` would hold it. */
  initialNames?: Record<string, string>
}) {
  const [filter, setFilter] = useState<VoiceFilter>(initial)
  const [names, setNames] = useState(initialNames)
  // Rows merged into another voice; the story just hides them.
  const [merged, setMerged] = useState<ReadonlySet<string>>(new Set())
  const summary = flex
    ? buildFlexSummary()
    : songBook
      ? buildSongBookSummary()
      : buildSummary(handMade, noOverview, score).summary
  const scoreRow = summary.scoreRow && rowMatchesFilter(summary.scoreRow, filter) ? summary.scoreRow : null
  const shown = (key: string) => !merged.has(key)
  const setVoices = summary.orderedRows
    .filter((r) => shown(r.key))
    .map((r) => ({ rowKey: r.key, instrument: r.instrument, heading: names[r.key] ?? (r.raw || r.label) }))
  const sections = summary.sections
    .map((s) => ({ ...s, rows: s.rows.filter((r) => shown(r.key) && rowMatchesFilter(r, filter)) }))
    .filter((s) => s.rows.length > 0)
  return (
    <Flex direction="column" gap="3" p="4" style={{ maxWidth: 1100 }}>
      <VoiceFilterBar
        counts={countVoiceFilters(summary.scoreRow ? [summary.scoreRow, ...summary.orderedRows] : summary.orderedRows)}
        value={filter}
        onChange={setFilter}
        pageReview={countPageReview(voiceRowPages(summary))}
        hasOverview={summary.hasOverview || summary.hasFlexParts}
        overview={noOverview || flex || songBook ? undefined : <Button size="1" variant="surface" color="gray">Oversikt</Button>}
      />
      <VoiceTable>
        {scoreRow && (
          <VoiceTableGroup displayName="Dirigent">
            <VoiceTableRow row={scoreRow} heading={scoreRow.label} rescanPending={false} onRescanChange={noop}>
              {scoreRow.pages.map((p) => (
                <div key={p.id} style={{ width: VOICE_THUMB_WIDTH, flexShrink: 0 }}>
                  <PageThumbnail page={p} onClick={noop} compact />
                </div>
              ))}
            </VoiceTableRow>
          </VoiceTableGroup>
        )}
        {sections.map((section) => (
          <VoiceTableGroup key={section.groupKey} displayName={section.displayName}>
            {section.rows.map((row) => {
              const detected = row.raw || row.label
              const custom = names[row.key] ?? null
              const heading = splitVoiceHeading(custom ?? headingWithoutPart(detected, row.instrument.part), row.group)
              return (
              <VoiceTableRow
                key={row.key}
                row={row}
                heading={heading.name}
                headingDetail={heading.detail}
                rawTooltip={custom ? `Funnet som «${detected}»` : null}
                hasOverview={summary.hasOverview}
                rename={{
                  value: custom ?? detected,
                  renamed: custom !== null,
                  pageCount: row.pages.length,
                  onSave: async (name, opts) => {
                    const next = name.trim()
                    if (!opts?.keep && next && next !== detected) {
                      const others = setVoices.filter((v) => v.rowKey !== row.key)
                      const sameSet = findSameSetVoices(next, row.instrument, others)
                      const library = suggestLibraryNames(next, voiceMeant(next, row.instrument), LIBRARY)
                      if (sameSet.length > 0 || library.length > 0) return { saved: false, sameSet, library }
                    }
                    setNames((n) => {
                      const { [row.key]: _old, ...rest } = n
                      return next && next !== detected ? { ...rest, [row.key]: next } : rest
                    })
                    return { saved: true }
                  },
                  onMerge: async () => setMerged((m) => new Set([...m, row.key])),
                }}
                rescanPending={false}
                onRescanChange={noop}
                onRemove={
                  row.source === "manual" && row.pages.length === 0
                    ? () => setMerged((m) => new Set([...m, row.key]))
                    : undefined
                }
              >
                {row.pages.map((p) => (
                  <div key={p.id} style={{ width: VOICE_THUMB_WIDTH, flexShrink: 0 }}>
                    <PageThumbnail page={p} onClick={noop} compact />
                  </div>
                ))}
              </VoiceTableRow>
              )
            })}
          </VoiceTableGroup>
        ))}
      </VoiceTable>
    </Flex>
  )
}

/** Every voice, with the chips on top. Click a chip to narrow the table. */
export const AllVoices: StoryFn = () => <TableWithBar />

/** "Trenger ny skann" picked: only the voices to send back to the scanner. */
export const RescanOnly: StoryFn = () => <TableWithBar initial="rescan" />

/** A voice a member renamed: the pencil opens the field, with "Bruk oppdaget navn". */
export const Renamed: StoryFn = () => {
  const { summary } = buildSummary()
  const first = summary.orderedRows[0]
  return <TableWithBar initialNames={first ? { [first.key]: "Fløyte I (solo)" } : {}} />
}

/** Voices made with "Ny stemme": "Bass Line Reinforcement" sits under
 *  Tuba/Bass with its pages like any voice (no "made by hand" line: the
 *  director expects many of these), and the empty "Flex Part 3" under Annet says
 *  "Ingen sider" (not "Mangler") and can be removed. */
export const HandMadeVoices: StoryFn = () => <TableWithBar handMade />

/** No overview page: the warning stands where the "Oversikt" button does in
 *  the other stories, so the bar reads the same either way. */
export const NoOverview: StoryFn = () => <TableWithBar noOverview />

/** The set's score next to its parts: one "Partitur" row first, under
 *  Dirigent, with page review like a voice. */
export const WithScore: StoryFn = () => <TableWithBar score="with-parts" />

/** A set that holds only a score: no voice is missing, so only the
 *  "Partitur" row shows. */
export const ScoreOnly: StoryFn = () => <TableWithBar score="only" />

/** A flex set: one group for each part, "Part 4" with no sheet, the beginners'
 *  part and the drums last. No warning about a missing overview page. */
export const FlexSet: StoryFn = () => <TableWithBar flex />

/** A song book: the flute has 1 page where the others have 11, so its row
 *  says which songs it may be missing, "kan mangle sang 1 til 16". */
export const SongBook: StoryFn = () => <TableWithBar songBook />
