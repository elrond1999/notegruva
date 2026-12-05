import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { useState, type ReactNode } from "react"
import type { PageEntry } from "@/app/_components/types"
import { VoicePickerPanelView, type VoicePickerPanelViewProps } from "./voice-picker-panel"
import { otherPickerGroups, pickerGroups } from "./voice-picker-model"
import { usualVoicesFrom, type LibraryVoiceRow } from "@/lib/usual-voices"
import { computeVoiceValidationSummary, type ExpectedInstrument } from "./voice-validation-summary"

export default { title: "Voice Picker" } satisfies Meta

const noop = () => {}

interface Spec {
  name: string
  key: string
  voice: number
  clef?: string
  /** Pages on the voice. 0 = the overview lists it, no page has it. */
  pages: number
  raw?: string
}

// A band set of the usual size (about 30 voices), with three voices missing.
const SPECS: Spec[] = [
  { name: "flute", key: "C", voice: 1, pages: 2 },
  { name: "piccolo", key: "C", voice: 1, pages: 1 },
  { name: "oboe", key: "", voice: 1, pages: 1 },
  { name: "clarinet", key: "Bb", voice: 1, pages: 3 },
  { name: "clarinet", key: "Bb", voice: 2, pages: 2 },
  { name: "clarinet", key: "Bb", voice: 3, pages: 0 },
  { name: "alto clarinet", key: "Eb", voice: 1, pages: 1 },
  { name: "bass clarinet", key: "Bb", voice: 1, pages: 1 },
  { name: "bassoon", key: "", voice: 1, pages: 1 },
  { name: "alto sax", key: "Eb", voice: 1, pages: 2 },
  { name: "alto sax", key: "Eb", voice: 2, pages: 1 },
  { name: "tenor sax", key: "Bb", voice: 1, pages: 1 },
  { name: "baritone sax", key: "Eb", voice: 1, pages: 1 },
  { name: "cornet", key: "Bb", voice: 1, pages: 2 },
  { name: "cornet", key: "Bb", voice: 2, pages: 1 },
  { name: "cornet", key: "Bb", voice: 3, pages: 0 },
  { name: "horn", key: "F", voice: 1, pages: 1 },
  { name: "horn", key: "F", voice: 2, pages: 1 },
  { name: "horn", key: "F", voice: 3, pages: 1 },
  { name: "horn", key: "F", voice: 4, pages: 0 },
  { name: "baritone", key: "", voice: 1, clef: "bass", pages: 1 },
  { name: "baritone", key: "", voice: 1, clef: "treble", pages: 1 },
  { name: "trombone", key: "", voice: 1, pages: 1 },
  { name: "trombone", key: "", voice: 2, pages: 1 },
  { name: "trombone", key: "", voice: 3, pages: 1 },
  { name: "tuba", key: "", voice: 1, pages: 2 },
  { name: "string bass", key: "", voice: 1, pages: 1 },
  { name: "timpani", key: "", voice: 1, pages: 1 },
  { name: "percussion", key: "", voice: 1, pages: 2, raw: "Percussion I (Snare Drum, Bass Drum)" },
  { name: "vocal", key: "", voice: 1, pages: 0, raw: "Opt. SATB Choir" },
]

const HAND_MADE: ExpectedInstrument = {
  name: "bass line reinforcement",
  key: "",
  voice: 1,
  label: "Bass Line Reinforcement",
  group: "tuba-bass",
  source: "manual",
}

const ORDINAL = ["", "1st", "2nd", "3rd", "4th"]

/** The part's name as a publisher prints it: "2nd Bb Clarinet", "Baritone (T.C.)". */
function printedName(spec: Spec): string {
  const name = spec.name.replace(/\b\w/g, (c) => c.toUpperCase())
  const numbered = SPECS.filter((s) => s.name === spec.name && s.clef === spec.clef).length > 1
  const clef = spec.clef === "treble" ? " (T.C.)" : spec.clef === "bass" ? " (B.C.)" : ""
  return [numbered ? ORDINAL[spec.voice] : "", spec.key && spec.key !== "C" ? spec.key : "", name].filter(Boolean).join(" ") + clef
}

function voicePage(spec: Spec, idx: number): PageEntry {
  return {
    id: `${spec.name}-${spec.voice}-${spec.clef ?? ""}-${idx}`.replace(/\s+/g, "-"),
    name: `${spec.name} ${spec.voice}, side ${idx + 1}`,
    jobId: "story",
    cleanStatus: "done",
    activeStage: null,
    pageCategory: "instrument",
    assignedInstrument: { name: spec.name, key: spec.key, voice: spec.voice, clef: spec.clef, pageIndex: idx + 1 },
  }
}

function build(count = SPECS.length) {
  const specs = SPECS.slice(0, count)
  const expected: ExpectedInstrument[] = [
    ...specs.map((s): ExpectedInstrument => ({
      name: s.name,
      key: s.key,
      voice: s.voice,
      clef: s.clef,
      // Each overview line has its own text; lines with the same text are one row.
      raw: s.raw ?? printedName(s),
      source: "overview",
    })),
    HAND_MADE,
  ]
  const pages = specs.flatMap((s) => Array.from({ length: s.pages }, (_, i) => voicePage(s, i)))
  const { sections } = computeVoiceValidationSummary(expected, pages)
  // category-view passes the heading its voice table shows; the overview's
  // own text is close enough here.
  return {
    groups: pickerGroups(sections, (row) => row.raw || row.label),
    otherGroups: otherPickerGroups(sections, usualVoicesFrom(LIBRARY, 51)),
    sections,
  }
}

// The band's library: how many of its 51 sets have each voice (Store Bergan,
// counted 2026-12-01). The set above lacks bells, mallet percussion and more.
const LIBRARY: LibraryVoiceRow[] = [
  ["clarinet", "Bb", 1, 51], ["clarinet", "Bb", 2, 45], ["clarinet", "Bb", 3, 30], ["flute", "C", 1, 48],
  ["trumpet", "Bb", 1, 47], ["trumpet", "Bb", 2, 40], ["horn", "F", 1, 47], ["alto sax", "Eb", 1, 47],
  ["tuba", "", 1, 45], ["oboe", "", 1, 35], ["bells", "", 1, 27], ["timpani", "", 1, 25],
  ["mallet percussion", "", 1, 23], ["drum set", "", 1, 9], ["chimes", "", 1, 1],
].map(([name, key, voice, sets]) => ({ name: String(name), key: String(key), voice: Number(voice), clef: null, sets: Number(sets) }))

/** The panel the page view gives the list on a big screen: 370 px wide, as
 *  high as the window, on the right of the dark page view. */
function SidePanel({ children }: { children: ReactNode }) {
  return (
    <div style={{ display: "flex", justifyContent: "flex-end", height: 680, background: "rgb(24, 16, 10)" }}>
      <div
        style={{
          boxSizing: "border-box",
          width: 370,
          height: "100%",
          padding: "var(--space-5)",
          background: "var(--color-panel-solid)",
          boxShadow: "-12px 0 40px rgba(0, 0, 0, 0.35)",
        }}
      >
        {children}
      </div>
    </div>
  )
}

/** The sheet the page view gives the list on a phone held upright: the lower
 *  70 % of a 390 x 700 screen. */
function PhoneSheet({ children }: { children: ReactNode }) {
  return (
    <div style={{ position: "relative", width: 390, height: 700, background: "rgb(24, 16, 10)", overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          boxSizing: "border-box",
          height: "70%",
          padding: "var(--space-4) var(--space-4) var(--space-3)",
          borderRadius: "22px 22px 0 0",
          background: "var(--color-panel-solid)",
          boxShadow: "0 -12px 40px rgba(0, 0, 0, 0.4)",
        }}
      >
        {children}
      </div>
    </div>
  )
}

function List({
  count,
  initialQuery = "",
  frame: Frame = SidePanel,
  ...props
}: Partial<VoicePickerPanelViewProps> & { count?: number; initialQuery?: string; frame?: typeof SidePanel }) {
  const { groups, otherGroups } = build(count)
  const [query, setQuery] = useState(initialQuery)
  const [picked, setPicked] = useState<string | null>(null)
  return (
    <>
      {/* What the last click chose, so a driven screenshot proves the click. */}
      <output id="picked">{picked ?? "ingen valgt"}</output>
      <Frame>
        <VoicePickerPanelView
          groups={groups}
          otherGroups={otherGroups}
          currentRowKey={null}
          query={query}
          onQueryChange={setQuery}
          pending={null}
          error={null}
          onPick={(rowKey) => setPicked(`stemme: ${rowKey}`)}
          onNewVoice={(name) => setPicked(`ny stemme: «${name}»`)}
          onClose={() => setPicked("lukket")}
          {...props}
        />
      </Frame>
    </>
  )
}

/** A page with no voice: every voice of the set, the missing ones in orange,
 *  and "+ Ny stemme" under the list. */
export const NoVoiceYet: StoryFn = () => <List />

/** A page that is on a voice: its voice says "Her nå" and cannot be picked,
 *  and "Flytt til Ukategorisert" takes the page off it. */
export const OnAVoice: StoryFn = () => {
  const { sections } = build()
  const row = sections.flatMap((s) => s.rows).find((r) => r.instrument.name === "clarinet" && r.instrument.voice === 2)
  return <List currentRowKey={row?.key ?? null} onUnassign={noop} />
}

/** Typed search: the family's Norwegian name finds its voices. */
export const Searching: StoryFn = () => <List initialQuery="klarinett" />

/** A Norwegian name finds a voice the set lacks under "Andre stemmer". */
export const SearchingBandVoices: StoryFn = () => <List initialQuery="klokkespill" />

/** A set with no voices of the band's library offered (an older page). */
export const WithoutBandVoices: StoryFn = () => <List otherGroups={[]} />

/** Nothing matches: the typed text is offered as a new voice. */
export const NoMatch: StoryFn = () => <List initialQuery="Part 1 in Bb" />

/** A small set. */
export const SmallSet: StoryFn = () => <List count={6} />

/** A voice is being saved: its row spins and the rest is locked. */
export const Saving: StoryFn = () => {
  const { groups } = build()
  return <List pending={groups[2]?.voices[1]?.rowKey ?? null} />
}

export const Failed: StoryFn = () => <List error="Siden ble ikke flyttet. Prøv igjen." />

/** On a phone held upright: a sheet over the lower part of the page view, rows
 *  a finger high, and the search is not focused, so the keyboard stays down. */
export const PhoneSheetList: StoryFn = () => <List frame={PhoneSheet} touch onUnassign={noop} />

/** The panel on a phone on its side: 300 px wide and only as high as the screen. */
function LowPanel({ children }: { children: ReactNode }) {
  return (
    <div style={{ display: "flex", justifyContent: "flex-end", width: 844, height: 390, background: "rgb(24, 16, 10)" }}>
      <div
        style={{
          boxSizing: "border-box",
          width: 300,
          height: "100%",
          padding: "var(--space-3)",
          background: "var(--color-panel-solid)",
        }}
      >
        {children}
      </div>
    </div>
  )
}

/** On a phone on its side the panel is low: no title, and the buttons are at
 *  the end of the list. */
export const PhoneSideways: StoryFn = () => <List frame={LowPanel} touch compact />
