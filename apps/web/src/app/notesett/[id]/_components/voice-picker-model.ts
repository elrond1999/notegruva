/**
 * The pure half of "Velg stemme" (docs/use-cases.md, UC-6): which voices the
 * list beside the page holds, in what order, and which of them a typed search
 * keeps. No server imports, so vitest and the stories use the same rules as
 * the page.
 */
import { getInstrumentAliases, getInstrumentGroup, INSTRUMENT_GROUPS, sharedPartNames } from "@notegruva/parser"
import type { UsualVoice } from "@/lib/usual-voices"
import { formatVoiceHeading } from "@/lib/voice-heading"
import { foldName } from "@/lib/voice-similar"
import type { GroupedSection, InstrumentRow } from "./voice-validation-summary"

/** One voice of the set as the list offers it. */
export interface PickerVoice {
  rowKey: string
  /** The name its row in the voice table shows. */
  heading: string
  pageCount: number
  /** Why a voice with no pages has none: the overview lists it ("Mangler"),
   *  it is an optional part, or a person made it by hand. Null with pages. */
  empty: "missing" | "optional" | "manual" | null
  /** Every spelling the parser knows for its instruments, folded, so a
   *  search finds "Bells" by "klokkespill". */
  aliases: string
  /** A voice the set does not have yet (`otherPickerGroups`); null for a
   *  voice of the set. */
  other: { instrument: OtherInstrument; sets: number | null; listed: boolean } | null
}

/** The voice a page gets when it is put on a voice the set does not have. */
export interface OtherInstrument {
  name: string
  key: string
  voice: number
  clef?: string
}

/** The row key of a voice the set does not have: it has no row yet. */
const OTHER_PREFIX = "other:"

/** One instrument family with its voices. */
export interface PickerGroup {
  key: string
  displayName: string
  voices: PickerVoice[]
}

const GROUP_ORDER = new Map<string, number>(INSTRUMENT_GROUPS.map((g, i) => [g.key, i] as const))

/** The parts of a flex set first, in the order the sections come, then the
 *  families. */
const groupRank = (key: string): number => GROUP_ORDER.get(key) ?? -1

function aliasesOf(name: string): string {
  return sharedPartNames(name)
    .flatMap((n) => [n, ...getInstrumentAliases(n)])
    .map(foldName)
    .join(" ")
}

function emptyKind(row: InstrumentRow): PickerVoice["empty"] {
  if (row.pages.length > 0) return null
  if (row.isOptional) return "optional"
  return row.source === "manual" ? "manual" : "missing"
}

/**
 * Every voice of the set, by family. The order is fixed (family, instrument
 * name, voice number): the voice table floats missing voices to the front,
 * but here a voice must stay where it was after a page is put on it, so the
 * list reads the same every time it opens.
 */
export function pickerGroups(
  sections: ReadonlyArray<GroupedSection>,
  headingOf: (row: InstrumentRow) => string,
): PickerGroup[] {
  return [...sections]
    .sort((a, b) => groupRank(a.groupKey) - groupRank(b.groupKey))
    .map((section) => ({
      key: section.groupKey,
      displayName: section.displayName,
      voices: [...section.rows]
        .sort(
          (a, b) =>
            a.sortName.localeCompare(b.sortName) || a.sortVoice - b.sortVoice || a.key.localeCompare(b.key),
        )
        .map((row) => ({
          rowKey: row.key,
          heading: headingOf(row),
          pageCount: row.pages.length,
          empty: emptyKind(row),
          aliases: aliasesOf(row.instrument.name),
          other: null,
        })),
    }))
    .filter((group) => group.voices.length > 0)
}

/** "Bells" from "bells": the parser's names are lower case. */
function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Same instrument, voice and clef: the key is left out, as matching a page
 *  to a voice row leaves it out (match-expected.ts, pass 2). */
function sameIdentity(a: OtherInstrument, b: OtherInstrument): boolean {
  return a.name === b.name && a.voice === b.voice && (a.clef ?? "") === (b.clef ?? "")
}

/**
 * The voices the band usually has (lib/usual-voices.ts) that the set has no
 * row for, by family as `pickerGroups`. Picked, a page gets that voice and
 * the set gets its row. A voice hidden in a shared part ("Bells" in
 * "Oboe-Bells") has no row of its own, so it is offered here.
 */
export function otherPickerGroups(
  sections: ReadonlyArray<GroupedSection>,
  usual: ReadonlyArray<UsualVoice>,
): PickerGroup[] {
  const inSet: OtherInstrument[] = sections.flatMap((s) =>
    s.rows.flatMap((r) => (r.voices ?? [r.instrument.voice]).map((voice) => ({ ...r.instrument, voice }))),
  )
  const byGroup = new Map<string, PickerVoice[]>()
  for (const v of usual) {
    const instrument: OtherInstrument = { name: v.name, key: v.key, voice: v.voice, ...(v.clef ? { clef: v.clef } : {}) }
    if (inSet.some((s) => sameIdentity(s, instrument))) continue
    const group = getInstrumentGroup(v.name)
    const voices = byGroup.get(group) ?? []
    voices.push({
      rowKey: `${OTHER_PREFIX}${v.name}|${v.key}|${v.voice}|${v.clef ?? ""}`,
      heading: capitalize(formatVoiceHeading(v.name, v.key, v.voice, v.clef)),
      pageCount: 0,
      empty: null,
      aliases: aliasesOf(v.name),
      other: { instrument, sets: v.sets, listed: v.listed },
    })
    byGroup.set(group, voices)
  }
  return INSTRUMENT_GROUPS.filter((g) => byGroup.has(g.key)).map((g) => ({
    key: `${OTHER_PREFIX}${g.key}`,
    displayName: g.displayName,
    voices: (byGroup.get(g.key) ?? []).sort(
      (a, b) =>
        (b.other?.sets ?? 0) - (a.other?.sets ?? 0) ||
        a.heading.localeCompare(b.heading, "nb", { numeric: true }),
    ),
  }))
}

/** The voice the set does not have behind a row key, or null for a voice of the set. */
export function otherInstrumentOf(groups: ReadonlyArray<PickerGroup>, rowKey: string): OtherInstrument | null {
  if (!rowKey.startsWith(OTHER_PREFIX)) return null
  for (const g of groups) for (const v of g.voices) if (v.rowKey === rowKey) return v.other?.instrument ?? null
  return null
}

/**
 * The voices a typed search keeps. Every word must be in the voice's name, in
 * its family's name or in a spelling the parser knows for it, so "klarinett"
 * finds the "Clarinet" voices by their Norwegian section and "klokkespill"
 * finds "Bells". Case and punctuation are ignored. With no search, a voice
 * the set does not have shows only when it is `listed`.
 */
export function filterPickerGroups(groups: ReadonlyArray<PickerGroup>, query: string): PickerGroup[] {
  const words = foldName(query).split(" ").filter(Boolean)
  return groups
    .map((group) => {
      const family = foldName(group.displayName)
      return {
        ...group,
        voices: group.voices.filter((voice) => {
          if (words.length === 0) return voice.other === null || voice.other.listed
          const text = `${foldName(voice.heading)} ${family} ${voice.aliases}`
          return words.every((word) => text.includes(word))
        }),
      }
    })
    .filter((group) => group.voices.length > 0)
}

/** "2 sider", "Mangler", "Her nå": the small line under a voice's name. */
export function pickerVoiceStatus(voice: PickerVoice, isCurrent: boolean): string {
  if (isCurrent) return "Her nå"
  if (voice.other) return voice.other.sets ? `I ${voice.other.sets} sett` : "Ny stemme"
  if (voice.empty === "missing") return "Mangler"
  if (voice.empty === "optional") return "Valgfri"
  if (voice.empty === "manual") return "Ingen sider"
  return `${voice.pageCount} ${voice.pageCount === 1 ? "side" : "sider"}`
}
