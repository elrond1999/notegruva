/**
 * Notegruva instrument-group keys → Styreportalen `Instrumentgruppe` labels.
 * Per `docs/specs/third-party-ingest-styreportalen.md#instrumentgrupper-closed-list-17-options`.
 *
 * Unknown groups fall back to `Annet` (per spec — `Ikke instrument` is
 * reserved for non-musical attachments).
 */
import type { InstrumentGroupKey } from "@notegruva/parser"

/** The 17 fixed Instrumentgruppe options offered by Styreportalen. */
export type StyreportalenGruppe =
  | "Ikke instrument"
  | "Piano"
  | "Annet"
  | "Slagverk"
  | "Tuba/Bass"
  | "Trombone"
  | "Baritone/Euphonium"
  | "Horn"
  | "Flygelhorn"
  | "Kornett/Trompet"
  | "Saksofon"
  | "Fagott"
  | "Bass klarinett"
  | "Klarinett"
  | "Obo"
  | "Fløyte"
  | "Dirigent"

const GROUP_MAP: Record<InstrumentGroupKey, StyreportalenGruppe> = {
  floyte: "Fløyte",
  obo: "Obo",
  klarinett: "Klarinett",
  "bass-klarinett": "Bass klarinett",
  fagott: "Fagott",
  saksofon: "Saksofon",
  "kornett-trompet": "Kornett/Trompet",
  horn: "Horn",
  "baryton-euphonium": "Baritone/Euphonium",
  trombone: "Trombone",
  "tuba-bass": "Tuba/Bass",
  slagverk: "Slagverk",
  annet: "Annet",
  // Vocal/unknown — spec: never `Ikke instrument` for parsed parts.
  "ikke-instrument": "Annet",
}

export function mapGruppe(group: string | undefined | null): StyreportalenGruppe {
  if (!group) return "Annet"
  const mapped = GROUP_MAP[group as InstrumentGroupKey]
  return mapped ?? "Annet"
}

// `defaultStemme` was used by the deprecated Rediger-modal flow on the
// entry detail page. The current per-voice flow assigns stemmer on the
// upload page by matching `formatVoiceLabel` output against the band's
// right-panel labels case-insensitively — see
// `docs/specs/third-party-ingest-styreportalen.md#voice-label-resolution`.
