/**
 * Which of a note set's voices the band's Styreportalen voice list is missing,
 * and what to call them when we create them there. See
 * `docs/specs/third-party-ingest-styreportalen.md#creating-missing-voices`.
 *
 * Pure: the caller reads the band's list (`VoicesPage.list()`) and passes it in.
 */
import { flexPartTitle, getInstrumentGroup, isSharedPart, voiceWord } from "@notegruva/parser"
import type { AssignedInstrument } from "@/app/_components/types"
import { voiceGroupOf } from "@/lib/custom-voice"
import type { IngestFile } from "../types"
import type { SyncChanges } from "./notefil-plan"
import { mapGruppe } from "./instrument-map"
import type { StyreportalenGruppe } from "./instrument-map"
import { clefLabel } from "@/lib/voice-heading"
import {
  flexVoiceName,
  formatVoiceLabel,
  hasNoStandardName,
  isHandMade,
  sharedMemberLabels,
  sharedMembers,
  voiceLabeler,
} from "./voice-label"
import { DEFAULT_KEY, flexPartName, matchVoice, matchVoices, OTHER_VOICE, USUAL_KEY } from "./voice-match"

/** One row of the band's voice list at `/notearchive/voices`. */
export interface PortalVoice {
  name: string
  gruppe: string
  hidden: boolean
}

/** A voice we offer to create in the portal. */
export interface ProposedVoice {
  /** `voiceLabeler` label of the voice: what the upload loop looks for. For
   *  a voice a shared part needs, the plain label of that instrument
   *  ("trumpet Bb 1"). */
  key: string
  /** The name to create it under, in the band's own style. */
  name: string
  gruppe: StyreportalenGruppe
}

/** The assigned instrument of every instrument page, in page order. */
export function instrumentsOf(
  files: ReadonlyArray<Pick<IngestFile, "pageCategory" | "assignedInstrument" | "sortOrder">>,
): AssignedInstrument[] {
  return [...files]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .flatMap((f) =>
      f.pageCategory === "instrument" && f.assignedInstrument ? [f.assignedInstrument] : [],
    )
}

/**
 * The portal's standard name for an instrument, where it is not just our name
 * capitalised. Taken from the voice list bands start with ("Alt clarinet",
 * "Bass klarinett", "Tenor trombone 1", "Drums", "Klokkespill"); every other
 * instrument already matches it.
 */
const PORTAL_NAME: Readonly<Record<string, string>> = {
  "alto clarinet": "Alt clarinet",
  "bass clarinet": "Bass klarinett",
  trombone: "Tenor trombone",
  "drum set": "Drums",
  bells: "Klokkespill",
}

/** Groups whose voices carry no key in their name. */
const KEYLESS_GROUPS: ReadonlySet<string> = new Set(["slagverk", "annet", "ikke-instrument"])

/** How many numbered siblings to look at when borrowing the band's name. */
const SIBLING_SEARCH = 8

/**
 * The voices the upload loop would not find in `portal`, each with a
 * band-style name. Hidden portal voices count as existing, so we never create
 * a duplicate of one. Ordered as `instruments`.
 *
 * A name is always built from an instrument, its key and its number, never
 * from text printed on a page (owner, 2026-12-04: printed labels littered the
 * band's list with "FLUTE 3/PICCOLO" and "Oboe-Bells"). So a shared part
 * (one sheet for several instruments) is offered the plain voices it lacks
 * ("Trumpet 1"), and a flex part the one name "Part 3 in Eb". A part the
 * parser names by its printed label ("Bass Line Reinforcement") gets no
 * voice of its own: all of them share `OTHER_VOICE`, offered once when the
 * band lacks it. The one name that is kept as given is one a person typed
 * with "Ny stemme": that is their choice.
 */
export function proposeMissingVoices(
  instruments: ReadonlyArray<AssignedInstrument>,
  portal: ReadonlyArray<PortalVoice>,
): ProposedVoice[] {
  const names = portal.map((v) => v.name)
  const proposals: ProposedVoice[] = []
  const seenKeys = new Set<string>()
  const takenNames = new Set(names.map((n) => n.toLowerCase()))
  const labelOf = voiceLabeler(instruments)
  // Every plain voice of the set, the instruments of its shared parts
  // included: what decides if a voice 1 is the only one of its instrument.
  const plain = instruments.flatMap((a) => (a.part ? [] : isSharedPart(a.name) ? sharedMembers(a) : [a]))

  const offer = (key: string, proposal: Omit<ProposedVoice, "key">) => {
    if (takenNames.has(proposal.name.toLowerCase())) return
    takenNames.add(proposal.name.toLowerCase())
    proposals.push({ key, ...proposal })
  }

  // A plain voice of a known instrument, under a band-style name.
  const offerStyled = (key: string, a: AssignedInstrument, withClef: boolean) => {
    const styled = nameFromSibling(a, portal, withClef) ?? nameFromParts(a, plain, withClef)
    // The upload step must find the voice again by `key`; if the styled name
    // would not match, fall back to the label itself, which always does.
    offer(key, matchVoice(key, [styled.name]) ? styled : { ...styled, name: capitalize(key) })
  }

  for (const a of instruments) {
    const key = labelOf(a)
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    // A sheet of a flex set goes under its part ("Part 4 in F"), one voice
    // for all the instruments that have the part in that key.
    const flexVoice = flexVoiceName(a)
    if (flexVoice) {
      if (!matchVoice(flexVoice, names)) offer(key, { name: flexVoice, gruppe: flexGruppe(a) })
      continue
    }
    const other = hasNoStandardName(a)
    if (matchVoices({ label: key, members: sharedMemberLabels(a), other }, names).length > 0) continue

    // A shared part goes under the voices of its instruments. The ones the
    // band lacks are offered as plain voices; no voice is named by the label.
    if (isSharedPart(a.name)) {
      for (const member of sharedMembers(a)) {
        const memberKey = formatVoiceLabel(member)
        if (seenKeys.has(memberKey)) continue
        seenKeys.add(memberKey)
        if (matchVoice(memberKey, names)) continue
        offerStyled(memberKey, member, false)
      }
      continue
    }

    // A name the parser took from the page ("Bass Line Reinforcement")
    // never becomes a voice: every such part goes under the one shared voice.
    if (other) {
      offer(OTHER_VOICE, { name: OTHER_VOICE, gruppe: "Annet" })
      continue
    }

    // A voice a person made with "Ny stemme" is one new voice under the name
    // they typed, in the section they chose. A flex part has one fixed name,
    // however it was typed.
    if (isHandMade(a)) {
      offer(key, { name: flexPartName(key) ?? key, gruppe: mapGruppe(voiceGroupOf(a)) })
      continue
    }

    // The clef is part of the name only when the label carries it.
    offerStyled(key, a, key !== formatVoiceLabel(a))
  }
  return proposals
}

/** The group a flex part that names no instrument gets too, so all the voices of
 *  flex sets stand together in the band's list. */
function flexGruppe(a: AssignedInstrument): StyreportalenGruppe {
  return mapGruppe(getInstrumentGroup(a.part ? flexPartTitle(a.part).toLowerCase() : a.name))
}

/**
 * Borrow the band's name for another voice of the same instrument and key:
 * "Clarinet 2" exists, so voice 5 becomes "Clarinet 5"; "Clarinet in Eb"
 * exists, so voice 2 becomes "Clarinet in Eb 2". Takes that voice's group too.
 */
function nameFromSibling(
  a: AssignedInstrument,
  portal: ReadonlyArray<PortalVoice>,
  withClef: boolean,
): Omit<ProposedVoice, "key"> | null {
  const names = portal.map((v) => v.name)
  for (let n = 1; n <= SIBLING_SEARCH; n++) {
    if (n === a.voice) continue
    const match = matchVoice(formatVoiceLabel({ ...a, voice: n }, { withClef }), names)
    if (!match) continue
    const stem = match.replace(new RegExp(`\\s+${n}$`), "")
    const sibling = portal.find((v) => v.name === match)
    return {
      name: withVoice(stem, a.voice),
      gruppe: asGruppe(sibling?.gruppe) ?? mapGruppe(a.group),
    }
  }
  return null
}

/**
 * Build the name from the instrument itself when the band has no voice of it
 * yet. A lone voice 1 gets no number ("Timpani"), like the band's own
 * single-player voices.
 */
function nameFromParts(
  a: AssignedInstrument,
  instruments: ReadonlyArray<AssignedInstrument>,
  withClef: boolean,
): Omit<ProposedVoice, "key"> {
  // No key in the name of an instrument that is never told apart by key
  // (percussion, piano, strings, vocal): "Klokkespill", not "Klokkespill in C".
  const partKey = KEYLESS_GROUPS.has(getInstrumentGroup(a.name)) ? "" : a.key || DEFAULT_KEY[a.name]
  const key = partKey && USUAL_KEY[a.name] !== partKey ? ` in ${partKey}` : ""
  const clef = withClef && a.clef ? ` ${clefLabel(a.clef)}` : ""
  const stem = `${PORTAL_NAME[a.name] ?? capitalize(a.name)}${key}${clef}`
  const alone = !instruments.some(
    (o) =>
      o.name === a.name &&
      o.key === a.key &&
      o.voice !== a.voice &&
      (!withClef || o.clef === a.clef),
  )
  return {
    name: a.voice === 1 && alone ? stem : withVoice(stem, a.voice),
    gruppe: mapGruppe(a.group),
  }
}

/** "Clarinet" + 3 → "Clarinet 3"; the solo voice → "Solo clarinet", a junior part
 *  → "Junior clarinet". */
function withVoice(stem: string, voice: number): string {
  const word = voiceWord(voice)
  if (word) return `${capitalize(word)} ${stem.charAt(0).toLowerCase()}${stem.slice(1)}`
  return `${stem} ${voice}`
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

const GRUPPER: ReadonlySet<string> = new Set<StyreportalenGruppe>([
  "Ikke instrument",
  "Piano",
  "Annet",
  "Slagverk",
  "Tuba/Bass",
  "Trombone",
  "Baritone/Euphonium",
  "Horn",
  "Flygelhorn",
  "Kornett/Trompet",
  "Saksofon",
  "Fagott",
  "Bass klarinett",
  "Klarinett",
  "Obo",
  "Fløyte",
  "Dirigent",
])

export function isGruppe(s: string): s is StyreportalenGruppe {
  return GRUPPER.has(s)
}

function asGruppe(s: string | undefined): StyreportalenGruppe | null {
  return s && isGruppe(s) ? s : null
}

/**
 * Name the parts a sync sends as the band reads them: the voice in its list
 * each part goes into ("clarinet Bb 3" → "Clarinet 3"), or the name a missing
 * voice will be created under. A shared part filed under several voices
 * reads "Cornet 1 + Trumpet 1" (`instruments` tells which parts are shared),
 * also when one of them is still to be created.
 * Orders each list like the band's voice list
 * (cover and score first, voices still missing last), so the director sees
 * their own voices, not our labels, and does not read them as new voices.
 */
export function nameChanges(
  changes: SyncChanges,
  portal: ReadonlyArray<PortalVoice>,
  missing: ReadonlyArray<ProposedVoice>,
  instruments: ReadonlyArray<AssignedInstrument> = [],
): SyncChanges {
  const names = portal.map((v) => v.name)
  const labelOf = voiceLabeler(instruments)
  const membersOf = new Map(instruments.map((a) => [labelOf(a), sharedMemberLabels(a)]))
  const flexOf = new Map(instruments.flatMap((a) => {
    const voice = flexVoiceName(a)
    return voice ? [[labelOf(a), voice] as const] : []
  }))
  const others = new Set(instruments.filter(hasNoStandardName).map(labelOf))
  const named: Record<string, string> = {}
  const rank = new Map<string, number>()
  for (const key of [...changes.added, ...changes.changed, ...changes.held]) {
    if (key === "cover" || key === "score") {
      rank.set(key, -1)
      continue
    }
    const members = membersOf.get(key)
    // A part under the shared voice reads by its own name, or every one of
    // them would read "Annet".
    if (others.has(key) && !matchVoice(key, names)) {
      named[key] = `${key} (${OTHER_VOICE})`
      const at = names.findIndex((n) => n.toLowerCase() === OTHER_VOICE.toLowerCase())
      rank.set(key, at >= 0 ? at : names.length)
      continue
    }
    // Several sheets can share a flex part's voice, so each reads by its own
    // name, which starts with the voice.
    const flexVoice = flexOf.get(key)
    if (flexVoice) {
      const voice = matchVoice(flexVoice, names)
      named[key] = key
      rank.set(key, voice ? names.indexOf(voice) : names.length)
      continue
    }
    const matches = matchVoices({ label: key, members }, names)
    if (matches.length > 0) {
      named[key] = matches.join(" + ")
      rank.set(key, names.indexOf(matches[0]))
      continue
    }
    // A shared part with a voice still to create: the band's voice of each
    // instrument, or the name the missing one gets.
    const parts = (members ?? [key]).map(
      (m) => matchVoice(m, names) ?? missing.find((p) => p.key === m)?.name,
    )
    if (parts.every((p): p is string => p !== undefined)) named[key] = [...new Set(parts)].join(" + ")
    rank.set(key, names.length)
  }
  const ordered = (keys: string[]) =>
    keys
      .map((key, i) => ({ key, i }))
      .sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0) || a.i - b.i)
      .map((k) => k.key)
  return {
    ...changes,
    added: ordered(changes.added),
    changed: ordered(changes.changed),
    held: ordered(changes.held),
    names: named,
  }
}
