/**
 * Build the human-readable voice label that's appended to the note set title
 * to form a notefil filename. Per
 * `docs/specs/third-party-ingest-styreportalen.md#filename-convention-on-the-portal`.
 */
import { flexPartTitle, getInstrumentGroup, isSharedPart, namedPartOf, sharedPartNames, voiceWord } from "@notegruva/parser"
import type { AssignedInstrument } from "@/app/_components/types"
import { isCustomVoice } from "@/lib/custom-voice"
import { clefLabel } from "@/lib/voice-heading"
import { flexPartName } from "./voice-match"

/**
 * `<name> <key> <voice>` — name from `assignedInstrument.name`, key when set,
 * voice when > 0, "solo" for the solo voice. With `withClef`, the clef
 * follows ("BC" / "TC"). Examples:
 *   - {name: 'Trompet', key: 'B♭', voice: 1} → "Trompet B♭ 1"
 *   - {name: 'Trompet', key: 'B♭', voice: 0} → "Trompet B♭ solo"
 *   - {name: 'Klarinett'}                    → "Klarinett"
 *   - {name: 'euphonium', voice: 0, clef: 'bass'}, withClef → "euphonium solo BC"
 *
 * Pick the label for a voice of a whole set with `voiceLabeler`, which adds
 * the clef only where it is needed.
 */
export function formatVoiceLabel(
  assigned: AssignedInstrument | null | undefined,
  opts: { withClef?: boolean } = {},
): string {
  if (!assigned) return "Ukjent"
  const flexVoice = flexVoiceName(assigned)
  if (flexVoice) return flexFileLabel(flexVoice, assigned, opts)
  if (isSharedPart(assigned.name)) return sharedVoiceLabel(assigned, opts)
  if (isHandMade(assigned)) return customVoiceLabel(assigned, opts)
  const parts: string[] = []
  if (assigned.name) parts.push(assigned.name)
  if (assigned.key) parts.push(assigned.key)
  if (assigned.voice != null) parts.push(voiceWord(assigned.voice) ?? String(assigned.voice))
  if (opts.withClef && assigned.clef) parts.push(clefLabel(assigned.clef))
  return sanitiseFilename(parts.join(" "))
}

/**
 * The voice a sheet of a flex set goes under: its part and key, "Part 4 in F",
 * "Super Part in Eb", and just "Part 4" with no known key. The band hands out
 * parts, and who plays them changes, so the instrument is not in it
 * (docs/specs/third-party-ingest-styreportalen.md, *A flex part*). Null for
 * every other voice, also for a part that names no instrument ("Part 6 in
 * Eb"): its label is already this name.
 */
export function flexVoiceName(assigned: AssignedInstrument | null | undefined): string | null {
  if (!assigned?.part || isHandMade(assigned)) return null
  return `${flexPartTitle(assigned.part)}${assigned.key ? ` in ${assigned.key.replace(/♭/g, "b")}` : ""}`
}

/** The file of a flex sheet: its voice with the instrument after it, "Part 4 in
 *  F (Horn)", since several instruments can share the voice. */
function flexFileLabel(voice: string, assigned: AssignedInstrument, opts: { withClef?: boolean }): string {
  const names = sharedPartNames(assigned.name).join(", ")
  const number = voiceWord(assigned.voice) ?? (assigned.voice > 1 ? String(assigned.voice) : "")
  const clef = opts.withClef && assigned.clef ? clefLabel(assigned.clef) : ""
  const instrument = [names.charAt(0).toUpperCase() + names.slice(1), number, clef].filter(Boolean).join(" ")
  return sanitiseFilename(`${voice} (${instrument})`)
}

/**
 * The label of a shared part: one sheet whose printed label names several
 * instruments ("Trombones / Baritone BC / Bassoon", "1st Bb Cornet/Trumpet").
 * It goes to the portal as one file, and its label is the part key and the
 * file name, so the label is used as printed; it already holds the key and the voice
 * number. The "/" stays (the file name drops it later, the voice name keeps
 * it). Without a stored label (a page put on the voice by hand) the label is
 * built from the instrument names.
 */
function sharedVoiceLabel(assigned: AssignedInstrument, opts: { withClef?: boolean }): string {
  const clef = opts.withClef && assigned.clef ? ` ${clefLabel(assigned.clef)}` : ""
  const printed = tidy(assigned.label ?? "")
  if (printed) return `${printed}${clef}`
  const parts = [sharedPartNames(assigned.name).join(" / ")]
  if (assigned.key) parts.push(assigned.key)
  const word = voiceWord(assigned.voice ?? 1)
  if (word) parts.push(word)
  else if (assigned.voice && assigned.voice > 1) parts.push(String(assigned.voice))
  return `${tidy(parts.join(" "))}${clef}`
}

/**
 * Each instrument a shared part names as a plain voice, with the part's key
 * and voice number: "1st Bb Cornet/Trumpet" → cornet Bb 1 and trumpet Bb 1.
 * Empty for a part that is not shared, and in a flex set, where the sheet goes
 * under its part alone.
 */
export function sharedMembers(assigned: AssignedInstrument | null | undefined): AssignedInstrument[] {
  if (!assigned || assigned.part || !isSharedPart(assigned.name)) return []
  return sharedPartNames(assigned.name).map((name) => ({
    name,
    key: assigned.key,
    voice: assigned.voice ?? 1,
    group: getInstrumentGroup(name),
  }))
}

/**
 * The plain label of each instrument a shared part names: "cornet Bb 1",
 * "trumpet Bb 1". What `matchVoices` looks up in the band's list. Undefined
 * for a part that is not shared.
 */
export function sharedMemberLabels(
  assigned: AssignedInstrument | null | undefined,
): string[] | undefined {
  const members = sharedMembers(assigned)
  return members.length > 0 ? members.map((m) => formatVoiceLabel(m)) : undefined
}

/**
 * A voice a person made with "Ny stemme" (lib/custom-voice.ts): the parser
 * does not know its name, and it carries the name as typed. An unknown name
 * with no stored label (an old page assigned by hand) is not one: it keeps
 * the plain label with its key and number, so earlier part keys stay.
 */
export function isHandMade(assigned: AssignedInstrument): boolean {
  return isCustomVoice(assigned) && tidy(assigned.label ?? "") !== ""
}

/**
 * True for a part the parser names by its printed label ("Convertible Bass
 * Line", `NAMED_PARTS`): no instrument, and nobody chose the name. The band's
 * list gets no voice of that name; the part goes under `OTHER_VOICE`
 * (`matchVoices`). A name a person typed with "Ny stemme" is their choice and
 * still becomes a voice (owner, 2026-12-04).
 */
export function hasNoStandardName(assigned: AssignedInstrument | null | undefined): boolean {
  if (!assigned || !isHandMade(assigned)) return false
  const label = tidy(assigned.label ?? "")
  return flexPartName(label) === null && namedPartOf(label) !== undefined
}

/**
 * The label of a voice a person made by hand ("Bass Line Reinforcement"):
 * the name they typed, with no key and no number, since the name is all
 * there is.
 */
function customVoiceLabel(assigned: AssignedInstrument, opts: { withClef?: boolean }): string {
  const clef = opts.withClef && assigned.clef ? ` ${clefLabel(assigned.clef)}` : ""
  return `${tidy(assigned.label ?? "")}${clef}`
}

/** NFC, no backslash, single spaces. */
function tidy(value: string): string {
  return value.normalize("NFC").replace(/\\/g, " ").replace(/\s+/g, " ").trim()
}

/**
 * The voice label for each voice of a set. Two voices that differ only by
 * clef (a solo euphonium in B.C. and one in T.C.) would share a label and so
 * one notefil; those get the clef ("euphonium solo BC" / "euphonium solo
 * TC"). Every other voice keeps the plain label, so the part keys of earlier
 * syncs stay the same.
 */
export function voiceLabeler(
  instruments: ReadonlyArray<AssignedInstrument>,
): (assigned: AssignedInstrument) => string {
  // A shared part is named by its printed label, and OCR can read that label
  // a little differently on each of its pages. Every page of the voice takes
  // the label of its first page, so the voice stays one file.
  // A hand-made voice is named by its label too, so the same holds for it.
  const byLabel = (a: AssignedInstrument) => isSharedPart(a.name) || isHandMade(a)
  // "Part 2 in Eb" and "Part 2 in C" have the same name ("part 2"), so for a
  // voice with no instrument the key tells them apart.
  const sharedId = (a: AssignedInstrument) => `${a.name}|${a.voice}|${isHandMade(a) ? a.key : ""}`
  const printed = new Map<string, string>()
  for (const a of instruments) {
    if (byLabel(a) && a.label && !printed.has(sharedId(a))) printed.set(sharedId(a), a.label)
  }
  const named = (a: AssignedInstrument): AssignedInstrument =>
    byLabel(a) ? { ...a, label: printed.get(sharedId(a)) } : a

  // Only clefs that were read count. A page where OCR found no clef is not a
  // different clef: one tenor sax page in treble clef and one with no clef
  // read are the same voice, so they keep one label and one notefil.
  const clefsByLabel = new Map<string, Set<string>>()
  for (const a of instruments) {
    if (!a.clef) continue
    const plain = formatVoiceLabel(named(a))
    const clefs = clefsByLabel.get(plain) ?? new Set<string>()
    clefs.add(a.clef)
    clefsByLabel.set(plain, clefs)
  }
  return (a) => {
    const plain = formatVoiceLabel(named(a))
    const clash = (clefsByLabel.get(plain)?.size ?? 0) > 1
    return clash ? formatVoiceLabel(named(a), { withClef: true }) : plain
  }
}

/**
 * Strip path separators, collapse whitespace, NFC-normalise so `♭`, `å`,
 * `æ`, `ø` render consistently. The portal accepts the rest of UTF-8 fine.
 */
export function sanitiseFilename(value: string): string {
  return value
    .normalize("NFC")
    .replace(/[\\/]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Filename for a per-voice notefil. The portal prepends the noteset title
 * automatically when rendering the file list, so we only need the unique
 * voice label here — otherwise the title appears twice in every row of
 * the noteset overview.
 *
 * Dots are dropped: the upload page disables a file's row checkbox unless
 * its name splits into exactly two parts on "." (`name.pdf`), so a voice
 * like "Baritone B.C." could never be tagged (seen live 2026-12-14).
 */
export function buildNotefilFilename(voiceLabel: string): string {
  return sanitiseFilename(voiceLabel.replace(/\./g, " "))
}

export function buildCoverFilename(): string {
  return sanitiseFilename("Forside")
}

/** The score's file: every score page of the set in one PDF. */
export function buildScoreFilename(): string {
  return sanitiseFilename("Partitur")
}
