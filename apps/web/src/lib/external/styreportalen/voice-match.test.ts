import { describe, expect, it } from "vitest"
import { flexPartName, matchVoice } from "./voice-match"

// Real panel from the band tested live (May 2026). Keep the casing/spelling
// exact — the matcher returns the panel string verbatim.
const PANEL = [
  "Partitur",
  "Piccolo 1",
  "Piccolo 2",
  "Flute 1",
  "Flute 2",
  "Flute 3",
  "Alto flute",
  "Oboe 1",
  "Oboe 2",
  "English horn",
  "Clarinet in Eb",
  "Clarinet 1",
  "Clarinet 2",
  "Clarinet 3",
  "Clarinet 4",
  "Alt clarinet",
  "Bass klarinett",
  "Contrabass clarinet",
  "Bassoon 1",
  "Bassoon 2",
  "Contrabassoon",
  "Soprano Sax",
  "Alto sax 1",
  "Alto sax 2",
  "Tenor sax",
  "Baritone sax",
  "Bass sax",
  "Trumpet 1",
  "Trumpet 2",
  "Trumpet 3",
  "Cornet 1",
  "Cornet 2",
  "Cornet 3",
  "Flugelhorn",
  "Piccolo trumpet",
  "Flygelhorn",
  "Horn in F 1",
  "Horn in F 2",
  "Horn in F 3",
  "Horn in F 4",
  "Tenor horn in eb 1",
  "Tenor horn in eb 2",
  "Tenor horn in eb 3",
  "Euphonium 1",
  "Euphonium 2",
  "Baritone 1",
  "Baritone 2",
  "Tenor trombone 1",
  "Tenor trombone 2",
  "Tenor trombone 3",
  "Bass trombone",
  "Alt trombone",
  "Tuba 1",
  "Tuba 2",
  "Percussion 1",
  "Percussion 2",
  "Percussion 3",
  "Percussion 4",
  "Timpani",
  "Melodisk",
  "Xylophone",
  "Vibraphone",
  "Marimba",
  "Klokkespill",
  "Drums",
  "Trommesett",
  "Piano",
  "Organ",
  "Harp",
  "String bass",
  "Cello",
  "Electric guitar",
  "Non instrument",
]

describe("matchVoice", () => {
  it("matches case-insensitively when labels are otherwise identical", () => {
    expect(matchVoice("oboe 1", PANEL)).toBe("Oboe 1")
    expect(matchVoice("PIANO", PANEL)).toBe("Piano")
  })

  it("preserves exact panel casing in the return value", () => {
    expect(matchVoice("partitur", PANEL)).toBe("Partitur")
  })

  it("strips transposition keys when panel drops them", () => {
    expect(matchVoice("clarinet Bb 1", PANEL)).toBe("Clarinet 1")
    expect(matchVoice("clarinet Bb 2", PANEL)).toBe("Clarinet 2")
    expect(matchVoice("trumpet Bb 1", PANEL)).toBe("Trumpet 1")
    expect(matchVoice("trumpet Bb 2", PANEL)).toBe("Trumpet 2")
    expect(matchVoice("tuba Bb 1", PANEL)).toBe("Tuba 1")
  })

  it("handles `Horn in F` ↔ `Horn F` by dropping the 'in' word", () => {
    expect(matchVoice("horn F 1", PANEL)).toBe("Horn in F 1")
    expect(matchVoice("horn F 4", PANEL)).toBe("Horn in F 4")
  })

  it("drops trailing voice number when panel has the un-numbered form", () => {
    expect(matchVoice("baritone sax 1", PANEL)).toBe("Baritone sax")
    expect(matchVoice("tenor sax 1", PANEL)).toBe("Tenor sax")
    expect(matchVoice("soprano sax 1", PANEL)).toBe("Soprano Sax")
  })

  it("translates Norwegian↔English instrument names", () => {
    expect(matchVoice("bells 1", PANEL)).toBe("Klokkespill")
    expect(matchVoice("bass clarinet 1", PANEL)).toBe("Bass klarinett")
    expect(matchVoice("drum set 1", PANEL)).toBe("Drums")
  })

  it("drops the instrument's usual key, but no other key", () => {
    expect(matchVoice("oboe C 1", PANEL)).toBe("Oboe 1")
    expect(matchVoice("english horn F 1", PANEL)).toBe("English horn")
    expect(matchVoice("alto flute G 1", PANEL)).toBe("Alto flute")
    expect(matchVoice("clarinet Bb 1", ["Clarinet in Bb 1"])).toBe("Clarinet in Bb 1")
    expect(matchVoice("trumpet C 1", PANEL)).toBeNull()
  })

  it("reads the band's 'Alt' as 'Alto'", () => {
    expect(matchVoice("alto clarinet Eb 1", PANEL)).toBe("Alt clarinet")
    expect(matchVoice("alt trombone 1", PANEL)).toBe("Alt trombone")
  })

  it("defaults bare 'trombone N' to 'Tenor trombone N'", () => {
    expect(matchVoice("trombone 1", PANEL)).toBe("Tenor trombone 1")
    expect(matchVoice("trombone 2", PANEL)).toBe("Tenor trombone 2")
    expect(matchVoice("trombone 3", PANEL)).toBe("Tenor trombone 3")
    expect(matchVoice("trombone 1", ["Tenor trombone"])).toBe("Tenor trombone")
    expect(matchVoice("trombone 2", ["Tenor trombone"])).toBeNull()
  })

  it("finds 'Tenor trombone' for a keyed or solo bare trombone", () => {
    expect(matchVoice("trombone Bb 1", PANEL)).toBe("Tenor trombone 1")
    expect(matchVoice("trombone C 2", PANEL)).toBe("Tenor trombone 2")
    expect(matchVoice("trombone Bb solo", [...PANEL, "Solo tenor trombone"])).toBe("Solo tenor trombone")
  })

  it("puts a keyless horn in its default key", () => {
    expect(matchVoice("horn 1", PANEL)).toBe("Horn in F 1")
    expect(matchVoice("tenor horn 2", PANEL)).toBe("Tenor horn in eb 2")
    expect(matchVoice("horn 1", ["Horn in F"])).toBe("Horn in F")
  })

  it("files an Eb horn under the band's tenor horn", () => {
    expect(matchVoice("horn Eb 2", PANEL)).toBe("Tenor horn in eb 2")
    expect(matchVoice("horn Eb 3", PANEL)).toBe("Tenor horn in eb 3")
    // A voice the band names "Horn in Eb" wins.
    expect(matchVoice("horn Eb 1", [...PANEL, "Horn in Eb 1"])).toBe("Horn in Eb 1")
    expect(matchVoice("horn Eb 4", PANEL)).toBeNull()
    expect(matchVoice("horn F 2", PANEL)).toBe("Horn in F 2")
  })

  it("drops a key from an instrument no band names by key", () => {
    expect(matchVoice("bells C 1", PANEL)).toBe("Klokkespill")
    expect(matchVoice("string bass C 1", PANEL)).toBe("String bass")
    expect(matchVoice("tuba F 1", PANEL)).toBe("Tuba 1")
    // Where the key names the voice it stays.
    expect(matchVoice("trumpet C 1", PANEL)).toBeNull()
    expect(matchVoice("clarinet A 1", PANEL)).toBeNull()
  })

  it("gives a flex part one name", () => {
    expect(flexPartName("Part 3 in Eb")).toBe("Part 3 in Eb")
    expect(flexPartName("3 in eb")).toBe("Part 3 in Eb")
    expect(flexPartName("PART 7a in C")).toBe("Part 7a in C")
    expect(flexPartName("Part 3, Eb")).toBe("Part 3 in Eb")
    expect(flexPartName("Part 3, B.C.")).toBe("Part 3 B.C.")
    expect(flexPartName("Part 3")).toBe("Part 3")
    expect(flexPartName("1 in B♭")).toBe("Part 1 in Bb")
    expect(flexPartName("3")).toBeNull()
    expect(flexPartName("Clarinet in Eb")).toBeNull()
    expect(flexPartName("Part 1 in Bb TC")).toBeNull()
  })

  it("files a flex part only under the same part in the same key", () => {
    const band = ["3 in Eb", "Part 3", "Part 4 in C", "Clarinet 3"]
    // The voice an earlier sync made as "3 in Eb" is found.
    expect(matchVoice("Part 3 in Eb", band)).toBe("3 in Eb")
    expect(matchVoice("3 in Eb", ["Part 3 in Eb"])).toBe("Part 3 in Eb")
    expect(matchVoice("Part 3", band)).toBe("Part 3")
    expect(matchVoice("Part 3 in Bb", band)).toBeNull()
    expect(matchVoice("Part 4", band)).toBeNull()
    expect(matchVoice("Part 3 B.C.", [...band, "Part 3, B.C."])).toBe("Part 3, B.C.")
    expect(matchVoice("Part 3 B.C.", ["Part 3 in C", "Part 3"])).toBeNull()
  })

  it("keeps low brass in C in the plain voice", () => {
    expect(matchVoice("tuba C 1", PANEL)).toBe("Tuba 1")
    expect(matchVoice("euphonium C 2", PANEL)).toBe("Euphonium 2")
    expect(matchVoice("bass trombone C 1", PANEL)).toBe("Bass trombone")
  })

  it("never strips a key into a voice that names another key", () => {
    expect(matchVoice("horn Bb 1", PANEL)).toBeNull()
    expect(matchVoice("tenor horn Bb 1", PANEL)).toBeNull()
  })

  it("prefers the most specific match — exact key over stripped key", () => {
    // "Clarinet in Eb" should win over "Clarinet 1" for `clarinet Eb 1`.
    expect(matchVoice("clarinet Eb 1", PANEL)).toBe("Clarinet in Eb")
  })

  it("doesn't strip key when wanted has none (no false match into key-bearing panel slot)", () => {
    // A wanted `clarinet 1` should match `Clarinet 1`, NOT `Clarinet in Eb`.
    expect(matchVoice("clarinet 1", PANEL)).toBe("Clarinet 1")
  })

  it("handles Unicode flat (♭) the same as ASCII (b)", () => {
    expect(matchVoice("clarinet B♭ 1", PANEL)).toBe("Clarinet 1")
    expect(matchVoice("trumpet B♭ 2", PANEL)).toBe("Trumpet 2")
  })

  it("returns null for genuinely unmappable voices", () => {
    expect(matchVoice("vocal 1", PANEL)).toBeNull()
    expect(matchVoice("snare drum 1", PANEL)).toBeNull()
    expect(matchVoice("cymbals 2", PANEL)).toBeNull()
    expect(matchVoice("totally made up", PANEL)).toBeNull()
  })

  it("doesn't drop voice numbers > 1 (would collide with voice-1 slot)", () => {
    // `baritone sax 2` shouldn't match `Baritone sax` — that's the voice-1
    // slot. Must stay null so the caller skips rather than mis-assigns.
    expect(matchVoice("baritone sax 2", PANEL)).toBeNull()
    expect(matchVoice("tenor sax 2", PANEL)).toBeNull()
  })

  it("matches a solo voice whichever side the panel puts 'solo'", () => {
    expect(matchVoice("clarinet Bb solo", ["Clarinet 1", "Solo clarinet"])).toBe("Solo clarinet")
    expect(matchVoice("trumpet Bb solo", ["Trumpet 1", "Trumpet solo"])).toBe("Trumpet solo")
    expect(matchVoice("clarinet Bb solo", PANEL)).toBeNull()
    expect(matchVoice("clarinet Bb junior", ["Clarinet 1", "Junior clarinet"])).toBe("Junior clarinet")
    expect(matchVoice("clarinet Bb junior", PANEL)).toBeNull()
  })

  it("matches a clef voice only to a panel voice with the same clef", () => {
    const panel = ["Solo euphonium", "Solo euphonium (B.C.)", "Euphonium TC 2", "Baritone treble clef"]
    expect(matchVoice("euphonium solo BC", panel)).toBe("Solo euphonium (B.C.)")
    expect(matchVoice("euphonium 2 TC", panel)).toBe("Euphonium TC 2")
    expect(matchVoice("baritone 1 TC", panel)).toBe("Baritone treble clef")
    expect(matchVoice("euphonium solo TC", panel)).toBeNull()
    // A plain label never lands on a clef voice.
    expect(matchVoice("euphonium solo", panel)).toBe("Solo euphonium")
    expect(matchVoice("euphonium 2", panel)).toBeNull()
  })
})
