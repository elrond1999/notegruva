import { expect, it } from "vitest"
import { instrument, identify, midiDrum, timbre } from "./instruments"

it("recognizes band and mallet parts even with generic OMR metadata", () => {
  const names = [
    "flute",
    "oboe",
    "clarinet 2",
    "alto sax",
    "baritone sax",
    "tenor sax",
    "cornet (Bb)",
    "horn 4 (Eb)",
    "baritone (Bb)",
    "trombone",
    "tuba",
    "mallet percussion",
    "percussion 1",
    "percussion 2",
  ]
  expect(names.map((name) => instrument(name, "Voice", false, "Voice"))).toEqual([
    "Fløyte",
    "Obo",
    "Klarinett",
    "Altsaksofon",
    "Barytonsaksofon",
    "Tenorsaksofon",
    "Kornett",
    "Horn",
    "Baryton",
    "Trombone",
    "Bass",
    "Xylofon",
    "Slagverk",
    "Effektslagverk",
  ])
  expect(identify("Pauker")).toBe("Pauker")
  expect(identify("suspended cymbal")).toBe("Hengecymbal")
  expect(instrument("Voice", "Voice", true, "Piano")).toBe("Slagverk")
  expect(instrument("Voice", "Voice", false, "Glockenspiel")).toBe("Klokkespill")
})
const note = { voice: "1", step: "C", octave: 5, drum: true }
it("separates drums by voice or position and honors explicit assignments", () => {
  expect(timbre("Slagverk", note)).toBe("Skarptromme")
  expect(timbre("Slagverk", { ...note, voice: "2" })).toBe("Stortromme")
  expect(timbre("Slagverk", { ...note, step: "F", octave: 4 })).toBe("Stortromme")
  expect([37, 39, 50, 55, 57, 82].map(midiDrum)).toEqual([
    "Stortromme",
    "Skarptromme",
    "Cymbal",
    "Tamburin",
    "Kubjelle",
    "Triangel",
  ])
  expect(timbre("Slagverk", { ...note, instrument: midiDrum(57) })).toBe("Kubjelle")
  expect(timbre("Triangel", { ...note, instrument: "Kubjelle" })).toBe("Triangel")
})
it("handles auxiliary percussion scanned with bass clef", () => {
  const hit = { ...note, drum: false, clef: "F", octave: 3 }
  expect(["B", "C", "E"].map((step) => timbre("Effektslagverk", { ...hit, step }))).toEqual([
    "Cymbal",
    "Kubjelle",
    "Tamburin",
  ])
  expect(timbre("Effektslagverk", { ...hit, instrument: "Fløytesignal" })).toBe("Fløytesignal")
  expect(timbre("Pauker", hit)).toBe("Pauker")
})

it("respects manual sounds and restores MusicXML cues in auto mode", () => {
  const hit = { ...note, drum: false, instrument: "Xylofon" }
  expect(timbre("Marimba", hit, true)).toBe("Marimba")
  expect(timbre("Marimba", hit)).toBe("Xylofon")
  expect(timbre("Klokkespill", { ...note, instrument: "Cymbal" }, true)).toBe("Klokkespill")
})
