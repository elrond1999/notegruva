import { describe, expect, it } from "vitest"
import { frequency, sequence, soloVoice } from "./player"
import { midi, type Hit, type Score } from "./score"
describe("MusicXML audition", () => {
  it("keeps the first beat before the coda on the return", () => {
    const order = sequence(1, 62, true)
    expect(order).toHaveLength(78)
    expect(order[38]).toEqual({ bar: 5, cut: false })
    expect(order[53]).toEqual({ bar: 20, cut: true })
    expect(order[54].bar).toBe(39)
  })
  it("plays a selected range without extra measures", () => {
    expect(sequence(36, 38, true).map((m) => m.bar)).toEqual([36, 37, 38])
    expect(sequence(38, 39, false).map((m) => m.bar)).toEqual([38, 39])
  })
  it("plays written pitches, accidentals, and transposition", () => {
    const a = { step: "A", octave: 4, alter: 0 } as Hit
    expect(frequency(a, 0)).toBe(440)
    expect(frequency(a, -2)).toBeCloseTo(392, 1)
    expect(frequency(a, 13)).toBeCloseTo(932.33, 2)
    expect(midi("B", 4, -1)).toBe(70)
  })
})

it("solos either drum without shifting attacks or losing silent bars", () => {
  const score = {
    bars: [
      {
        beats: 4,
        hits: [
          { voice: "1", beat: 0 },
          { voice: "2", beat: 2 },
        ],
      },
      { beats: 4, hits: [{ voice: "1", beat: 0 }] },
    ],
  } as Score
  expect(soloVoice(score, "2").bars.map((b) => b.hits.map((h) => h.beat))).toEqual([[2], []])
  expect(soloVoice(score, "1").bars[0].hits).toHaveLength(1)
  expect(soloVoice(score, "")).toBe(score)
  expect(score.bars[0].hits).toHaveLength(2)
})
