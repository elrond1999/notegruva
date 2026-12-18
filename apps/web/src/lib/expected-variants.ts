/**
 * Pure logic for augmenting `note_sets.expected_instruments` with voices
 * discovered in scans on top of the overview-declared list.
 *
 * Source of each entry (Option C):
 *   - `overview`         — declared on the overview page; anchors the
 *                          "missing voice" warning.
 *   - `overview-variant` — same name+voice as an overview entry, different
 *                          key or clef (e.g. publisher prints Bb tuba
 *                          alongside a declared "Tuba"). Does NOT count as
 *                          missing on its own; a sibling variant with
 *                          pages satisfies its overview slot.
 *   - `scan-only`        — name not present in the overview at all. Kept
 *                          as a first-class voice but rendered with a
 *                          marker so a human can sanity-check the OCR.
 *   - `manual`:            a voice a person made with "Ny stemme"
 *                          (lib/custom-voice.ts). No analysis writes or
 *                          drops it: it stays, also with no pages, until a
 *                          person removes it. Never counts as missing.
 *
 * The function is pure — feed it the existing expected list and the
 * scan-derived instruments, get back the new list. The DB caller is a
 * thin wrapper that reads/writes around this.
 */

import { isSharedPart, sharedPartNames } from "@notegruva/parser"
import { voiceNameId } from "@/lib/voice-names"

type Clef = "treble" | "bass" | "c" | "percussion"
export type ExpectedSource = "overview" | "overview-variant" | "scan-only" | "manual"

export interface ExpectedInstrument {
  /** Canonical instrument name; a shared part's is every name on its label
   *  joined with "+" (`sharedPartNames` in @notegruva/parser). */
  name: string
  key: string
  voice: number
  group: string
  clef?: Clef
  /** The part of a flex set (lib/flex-parts.ts). */
  part?: string
  raw: string
  /** The printed label of a shared part: its name in the voice table. */
  label?: string
  source: ExpectedSource
}

export interface ScanInstrument {
  name: string
  key: string
  voice: number
  clef?: Clef
  /** The part of a flex set (lib/flex-parts.ts). */
  part?: string
  group: string
  label?: string
}

/**
 * Rebuild the expected-instruments list from (a) the existing list and
 * (b) the scan-derived instrument list. Idempotent — running with the
 * same inputs returns equivalent output (modulo order, which is stable:
 * overview entries first, then scan additions in scan order).
 *
 * Existing entries tagged `overview-variant` or `scan-only` are dropped
 * from the baseline and rebuilt from `scans`, so a manual re-analyze
 * doesn't leak stale variants when a page is re-assigned.
 *
 * An entry with no `source` field is treated as legacy `overview` for
 * back-compat with sets written before the discriminator existed.
 *
 * `manual` entries are kept as they are, after the rest. A scan of a manual
 * voice gets no row of its own.
 */
export function computeExpectedWithVariants(
  previous: ExpectedInstrument[],
  scans: ScanInstrument[],
): ExpectedInstrument[] {
  // Normalise legacy entries: missing source → overview.
  const normalised = previous.map((e) => ({
    ...e,
    source: e.source ?? "overview",
  }))

  const overview = normalised.filter((e) => e.source === "overview")
  // A set with no overview entries that previously contained only
  // scan-only entries (the overview-less fallback path) gets a clean
  // rebuild from scans below. A set with an overview keeps it and adds
  // variants/scan-only on top.
  const hasOverview = overview.length > 0

  const baseline = hasOverview ? overview : []
  const manual = manualVoices(normalised)
  const seen = new Set<string>([...baseline, ...manual].map(voiceNameId))
  const overviewNameVoice = new Set(baseline.map((e) => `${e.name}|${e.voice}`))

  const additions: ExpectedInstrument[] = []
  for (const s of scans) {
    const k = voiceNameId(s)
    if (seen.has(k)) continue
    seen.add(k)
    // C clef is rare in band repertoire and a frequent template-detector
    // misread (the UI matcher already treats it as compatible with any
    // clef). A "c" scan must not spawn its own variant row next to a real
    // baseline slot — that row would exact-match the page in the UI and
    // steal it from the T.C./B.C. row it belongs to. Skip the addition
    // when a baseline entry with the same name+voice and a compatible key
    // exists; the matcher places the page onto it via clef softness.
    if (
      s.clef === "c" &&
      baseline.some(
        (e) =>
          e.name === s.name &&
          e.voice === s.voice &&
          (!e.key || !s.key || e.key === s.key),
      )
    ) {
      continue
    }
    const nv = `${s.name}|${s.voice}`
    // The overview names one sheet for several instruments ("C
    // Flute-Piccolo") and has no line for this instrument alone: a plain
    // "Flute" scan of that voice number is a page of that sheet. No row of
    // its own, so the matcher puts the page on the shared one.
    if (
      !overviewNameVoice.has(nv) &&
      baseline.some(
        (e) => isSharedPart(e.name) && e.voice === s.voice && sharedPartNames(e.name).includes(s.name),
      )
    ) {
      continue
    }
    const source: ExpectedSource = hasOverview
      ? overviewNameVoice.has(nv)
        ? "overview-variant"
        : "scan-only"
      : "scan-only"
    additions.push({
      name: s.name,
      key: s.key,
      voice: s.voice,
      group: s.group,
      ...(s.clef ? { clef: s.clef } : {}),
      ...(s.part ? { part: s.part } : {}),
      raw: "",
      ...(s.label ? { label: s.label } : {}),
      source,
    })
  }

  return [...baseline, ...additions, ...manual]
}

/** The voices a person made by hand, each once. */
export function manualVoices<T extends { name: string; key: string; voice: number; clef?: string; part?: string; source?: string }>(
  expected: readonly T[] | null | undefined,
): T[] {
  const seen = new Set<string>()
  return (expected ?? []).filter((e) => {
    if (e.source !== "manual" || seen.has(voiceNameId(e))) return false
    seen.add(voiceNameId(e))
    return true
  })
}

/**
 * A freshly analyzed expected list with the hand-made voices of the list it
 * replaces. Analysis rebuilds the list from the overview and the pages, and
 * neither knows a voice a person made; without this a re-analysis would drop
 * an empty one. A manual voice the new list already holds under the same
 * identity is not added twice.
 */
export function keepManualVoices<T extends { name: string; key: string; voice: number; clef?: string; part?: string; source?: string }>(
  next: readonly T[],
  previous: readonly T[] | null | undefined,
): T[] {
  const seen = new Set(next.map(voiceNameId))
  return [...next, ...manualVoices(previous).filter((e) => !seen.has(voiceNameId(e)))]
}

/** `expected` without the hand-made voice `voice`; other sources are kept. */
export function withoutManualVoice<T extends { name: string; key: string; voice: number; clef?: string; part?: string; source?: string }>(
  expected: readonly T[],
  voice: { name: string; key?: string; voice?: number; clef?: string; part?: string },
): T[] {
  const id = voiceNameId(voice)
  return expected.filter((e) => !(e.source === "manual" && voiceNameId(e) === id))
}
