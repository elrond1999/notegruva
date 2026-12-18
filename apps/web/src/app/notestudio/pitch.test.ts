import { measureHints } from "./key-signature"
import { it, expect } from "vitest"
import { shifts, adjust, clashes, previewKeys } from "./pitch"
import type { Score } from "./score"
import { transcript } from "../api/notestudio/read/transcript"
import { parseScore } from "@/lib/studio/xml"

const treble = (name: string, fifths: number) => ({ name, fifths, clef: "G" })
it("recovers missing B and Ess transpositions using a concert bass and mixed written keys", () => {
  expect(
    shifts([
      treble("clarinet", -1),
      treble("clarinet 2", -2),
      treble("cornet 2", -2),
      treble("cornet 3", -2),
      treble("horn 2", -1),
      treble("horn 4", -1),
      treble("Baryton-sax", -1),
      treble("trombone", -2),
      { name: "tuba", clef: "F", fifths: -4 },
      { name: "percussion", clef: "percussion" },
    ]),
  ).toEqual([3, -2, -2, -2, -9, -9, -21, -14, 0, 0])
})
it("keeps explicit concert and transposing voices and resolves labelled winds without a key vote", () => {
  expect(
    shifts([
      { ...treble("clarinet (Bb)", -1), explicit: 0, metadata: -2 },
      { ...treble("bass clarinet", -1), explicit: -14 },
      treble("horn (F)", -2),
      treble("alto sax (Eb)", 0),
      treble("trumpet (Bb)", -1),
      treble("flute (C)", -3),
    ]),
  ).toEqual([0, -14, -7, -9, -2, 0])
  expect(shifts([treble("horn", -1), treble("unknown", -1)])).toEqual([0, 0])
})
it("inherits the signature, respects natural signs by octave and resets each measure", () => {
  const doc = parseScore(
    transcript(
      JSON.stringify({
        fifths: -2,
        beats: 4,
        beatType: 4,
        clef: "G",
        uncertain: [],
        bars: ["E4:4 En4:4 E4:4 E5:4", "E4:4 F#4:4 F4:4 Fn4:4"],
      }),
    ),
  )
  expect(Array.from(doc.getElementsByTagName("alter"), (el) => el.textContent)).toEqual([
    "-1",
    "0",
    "0",
    "-1",
    "-1",
    "1",
    "1",
    "0",
  ])
})
function line(name: string, alter: number, drum = false) {
  return {
    name,
    sound: "",
    score: {
      bars: [
        {
          hits: [0, 1].map((beat) => ({
            beat,
            step: "E",
            octave: 5,
            alter,
            shift: -2,
            duration: 1,
            keyHint: -1,
            drum,
          })),
        },
      ],
    } as Score,
  }
}
it("auditions only corroborated key accidentals and keeps the original notes", () => {
  const lines = [line("A", 0), line("B", -1)]
  expect(clashes(lines)).toEqual([{ bar: 1, names: ["A", "B"] }])
  const preview = previewKeys(lines)
  expect(preview.count).toBe(2)
  expect(clashes(preview.corrected)).toEqual([])
  expect(lines[0].score.bars[0].hits[0].alter).toBe(0)
  expect(previewKeys([lines[0], line("C", -1, true)]).count).toBe(0)
  expect(clashes([lines[0], line("C", -1, true)])).toEqual([])
  expect(adjust(lines[0].score, 12).bars[0].hits[0].shift).toBe(10)
})

it("preserves the 15-part concert reference across reeds, brass and percussion", () => {
  const concert = (name: string) => ({ name, clef: "F", fifths: -3 })
  const parts = [
    treble("flute (C)", -3),
    treble("oboe", -3),
    treble("clarinet (Bb)", -1),
    treble("bass clarinet (Bb)", -1),
    treble("alto sax (Eb)", 0),
    treble("baritone sax (Eb)", 0),
    treble("tenor sax (Bb)", -1),
    treble("trumpet (Bb)", -1),
    treble("horn (F)", -2),
    treble("baritone (Bb)", -1),
    concert("trombone"),
    concert("tuba"),
    treble("mallet percussion", -3),
    { name: "percussion", clef: "percussion", fifths: 0 },
    concert("percussion 2"),
  ]
  const expected = [0, 0, -2, -14, -9, -21, -14, -2, -7, -14, 0, 0, 0, 0, 0]
  expect(shifts(parts)).toEqual(expected)
  expect(shifts(parts.map((part, i) => ({ ...part, explicit: expected[i] || undefined })))).toEqual(expected)
})

it("protects written accidentals on the same staff and octave and both ends of a tie", () => {
  const note = (extra = "", octave = "4", staff = "1") =>
    ({
      querySelector(selector: string) {
        if (selector === "pitch > step") return { textContent: "E" }
        if (selector === "pitch > octave") return { textContent: octave }
        if (selector === "staff") return { textContent: staff }
        return selector.split(", ").includes(extra) ? {} : null
      },
    }) as unknown as Element
  const hint = measureHints()
  expect(hint(note("accidental"), -2)).toBeUndefined()
  expect(hint(note(), -2)).toBeUndefined()
  expect(hint(note("", "5"), -2)).toBe(-1)
  expect(hint(note("", "4", "2"), -2)).toBe(-1)
  const next = measureHints()
  expect(next(note("tie"), -2)).toBeUndefined()
  expect(next(note("tied"), -2)).toBeUndefined()
  expect(next(note(), -2)).toBe(-1)
})
