export const drums = [
  "Skarptromme",
  "Stortromme",
  "Cymbal",
  "Hengecymbal",
  "Hi-hat",
  "Tamburin",
  "Kubjelle",
  "Triangel",
  "Treblokk",
  "Tomtom",
  "Fløytesignal",
]
export const pitchedPercussion = ["Klokkespill", "Xylofon", "Marimba", "Pauker"]
export const sounds = [
  "Kornett",
  "Horn",
  "Baryton",
  "Trombone",
  "Bass",
  "Fløyte",
  "Piccolo",
  "Obo",
  "Klarinett",
  "Fagott",
  "Altsaksofon",
  "Tenorsaksofon",
  "Barytonsaksofon",
  ...pitchedPercussion,
  "Slagverk",
  "Effektslagverk",
  ...drums,
  "Piano",
  "Orgel",
]
export const kit = (s: string) => s === "Slagverk" || s === "Effektslagverk" || drums.includes(s)
const labels: [RegExp, string][] = [
  [/cowbell|kubjelle/, "Kubjelle"],
  [/tambourine|tamburin|\btamb\./, "Tamburin"],
  [/triang/, "Triangel"],
  [/wood.?block|treblokk/, "Treblokk"],
  [/whistle|fløytesignal/, "Fløytesignal"],
  [/hi.?hat|hihat/, "Hi-hat"],
  [/susp.*cym|ride cym|hengecym/, "Hengecymbal"],
  [/cym|bekken/, "Cymbal"],
  [/\bs\.?d\.|snare|skarptrom|lilletrom|side drum/, "Skarptromme"],
  [/\bb\.?d\.|bass drum|stortrom|gran cassa|kick drum/, "Stortromme"],
  [/tom.?tom/, "Tomtom"],
  [/timpani|pauke/, "Pauker"],
  [/marimba/, "Marimba"],
  [/glock|klokkespill|\bbells\b/, "Klokkespill"],
  [/xyl|mallet|melodisk slagverk/, "Xylofon"],
  [/piccolo|pikkolo/, "Piccolo"],
  [/flute|fløyte/, "Fløyte"],
  [/oboe?|engelsk horn/, "Obo"],
  [/clarinet|klarinett/, "Klarinett"],
  [/trombone/, "Trombone"],
  [/bassoon|fagott/, "Fagott"],
  [/tenor.*sa[xk]/, "Tenorsaksofon"],
  [/bar[yi].*sa[xk]/, "Barytonsaksofon"],
  [/sax|saksofon/, "Altsaksofon"],
  [/euphon|baritone|baryton|tenorhorn/, "Baryton"],
  [/cornet|kornett|trump|trompet|flygelhorn/, "Kornett"],
  [/horn/, "Horn"],
  [/tuba|bass/, "Bass"],
  [/piano|klaver/, "Piano"],
  [/orgel|organ/, "Orgel"],
  [/(percussion|slagverk)\s*(2|ii)\b/, "Effektslagverk"],
  [/percussion|slagverk|drums/, "Slagverk"],
]
export function identify(name: string) {
  return labels.find(([pattern]) => pattern.test(name.toLowerCase().replaceAll("-", " ")))?.[1]
}
export function instrument(name: string, xmlName: string, unpitched: boolean, description: string) {
  const named = identify(name) ?? identify(xmlName)
  const described = identify(description)
  if (unpitched) return named && kit(named) ? named : described && kit(described) ? described : "Slagverk"
  return named ?? described ?? "Klarinett"
}

// MusicXML numbers percussion keys starting at 1. General MIDI starts at 0.
export function midiDrum(value: number) {
  const key = value - 1
  if ([35, 36].includes(key)) return "Stortromme"
  if ([37, 38, 39, 40].includes(key)) return "Skarptromme"
  if ([42, 44, 46].includes(key)) return "Hi-hat"
  if ([41, 43, 45, 47, 48, 50].includes(key)) return "Tomtom"
  if ([49, 52, 55, 57].includes(key)) return "Cymbal"
  if ([51, 53, 59].includes(key)) return "Hengecymbal"
  return (
    {
      54: "Tamburin",
      56: "Kubjelle",
      71: "Fløytesignal",
      72: "Fløytesignal",
      76: "Treblokk",
      77: "Treblokk",
      80: "Triangel",
      81: "Triangel",
    } as Record<number, string>
  )[key]
}
type Strike = {
  voice: string
  step: string
  octave: number
  clef?: string
  instrument?: string
  drum: boolean
}
export function timbre(sound: string, h: Strike, manual = false) {
  if (drums.includes(sound) || (manual && !kit(sound))) return sound
  if (!manual && h.instrument && (kit(sound) || pitchedPercussion.includes(sound) || h.drum))
    return h.instrument
  if (sound === "Effektslagverk") {
    // Approximate vertical positions for auxiliary parts misread with a pitched clef.
    const center = h.clef === "F" ? 22 : h.clef === "C" ? 28 : 34
    const position = h.octave * 7 + "CDEFGAB".indexOf(h.step) - center
    if (position === -1) return "Kubjelle"
    if (position === 1) return "Tamburin"
    if (position <= -3) return "Hengecymbal"
    return "Cymbal"
  }
  if (sound === "Slagverk" || h.drum)
    return h.voice === "2" || (h.step === "F" && h.octave === 4) ? "Stortromme" : "Skarptromme"
  return sound
}
