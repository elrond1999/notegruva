import { flexPartTitle, matchInstruments, sharedPartNames, voiceWord } from "@notegruva/parser";

/** Short clef names as band parts print them ("Euphonium (TC)"). */
const CLEF_LABELS: Record<string, string> = {
  treble: "TC",
  bass: "BC",
};

/** "treble" → "TC", "bass" → "BC"; a rarer clef keeps its own name. */
export function clefLabel(clef: string): string {
  return CLEF_LABELS[clef] ?? clef;
}

/**
 * The human-readable voice heading shown in the UI — e.g. "Trompet 2 (B♭)".
 *
 * Single source of truth for this format so every surface agrees: the
 * categorised view's per-voice cards (via `voice-validation-summary.ts`) and
 * the lightbox's voice navigation/title both render headings the same way.
 *
 * Distinct from `lib/external/styreportalen/voice-label.ts`'s
 * `formatVoiceLabel`, which builds a filename ("Trompet B♭ 2", no parens) for
 * the external ingest sink — a different concern.
 *
 * The voice number is shown only when > 1 (a lone voice needs no "1"); the
 * solo voice reads "solo" and a junior part "junior"; the key and the clef are parenthesised when
 * present. Callers pass `clef` only when it is needed to tell two voices
 * apart (see `disambiguateByClef` in `voice-validation-summary.ts`).
 */
export function formatVoiceHeading(
  name: string,
  key: string,
  voice: number,
  clef?: string,
): string {
  const details = [key, clef ? clefLabel(clef) : ""].filter(Boolean);
  const suffix = details.length > 0 ? ` (${details.join(", ")})` : "";
  // A shared part names all its instruments ("trombone / baritone /
  // bassoon"). Its printed label is the better name where it is known
  // (`sharedVoiceHeading`).
  const shown = sharedPartNames(name).join(" / ");
  const word = voiceWord(voice);
  if (word) return `${shown} ${word}${suffix}`;
  return voice > 1 ? `${shown} ${voice}${suffix}` : `${shown}${suffix}`;
}

/**
 * The heading of a voice that may be a shared part: its printed label when it
 * has one ("Trombones / Baritone BC / Bassoon", "1st Bb Cornet/Trumpet"),
 * which already holds the key and the voice number, else the plain heading.
 * A voice of a flex set has its part after it: "horn (F), Part 3".
 */
export function sharedVoiceHeading(inst: {
  name: string;
  key: string;
  voice: number;
  label?: string;
  part?: string;
}): string {
  return headingWithPart(inst.label?.trim() || formatVoiceHeading(inst.name, inst.key, inst.voice), inst.part);
}

/** The heading with the voice's flex part, unless it already names the part
 *  ("Part 6 in Eb"). */
export function headingWithPart(heading: string, part: string | undefined): string {
  if (!part) return heading;
  const title = flexPartTitle(part);
  return heading.toLowerCase().startsWith(title.toLowerCase()) ? heading : `${heading}, ${title}`;
}

/** The heading as a row under its own "Part 3" heading shows it. */
export function headingWithoutPart(heading: string, part: string | undefined): string {
  const suffix = part ? `, ${flexPartTitle(part)}` : "";
  return suffix && heading.endsWith(suffix) ? heading.slice(0, -suffix.length) : heading;
}

/** A voice heading split into the part's name and its instrument list. */
export interface VoiceHeadingParts {
  /** "Percussion I" */
  name: string;
  /** "(Snare Drum, Bass Drum, Hi-Hat Cymbals)", or null when there is none. */
  detail: string | null;
}

/** A bracket that only marks the part as optional, not an instrument list. */
const OPTIONAL_ONLY = /^\s*(?:opt(?:ional)?|ad\.?\s*lib\.?|valgfri)\.?\s*$/i;

/**
 * Split a publisher heading into the voice name and the instrument list in
 * its last brackets: "Percussion I (Snare Drum, Bass Drum)" reads as the
 * voice "Percussion I" played on snare and bass drum. The list is detail, not
 * the voice's name, so the UI shows it as a smaller second line.
 *
 * The brackets count as a list when they name an instrument the parser
 * knows, or, on a percussion voice (`group` "slagverk"), whatever they hold
 * except a bare "Opt." (publishers list equipment we have no alias for:
 * "Bongos, Congas"). Other brackets stay in the name: "Baritone (T.C.)",
 * "Trompet 2 (B♭)".
 */
export function splitVoiceHeading(heading: string, group: string): VoiceHeadingParts {
  const m = heading.match(/^(.*\S)\s*(\(([^()]*)\))\s*$/);
  if (!m) return { name: heading, detail: null };
  const [, name, detail, inner] = m;
  const isList =
    matchInstruments([inner]).entries.length > 0 ||
    (group === "slagverk" && !OPTIONAL_ONLY.test(inner) && inner.trim() !== "");
  return isList ? { name, detail } : { name: heading, detail: null };
}
