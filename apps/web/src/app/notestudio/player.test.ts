import { describe, expect, it } from "vitest"
import { sequence, type Signs } from "./navigation"
import { frequency, soloVoice, tiedLength } from "./player"
import { midi, type Hit, type Score } from "./score"
describe("MusicXML audition", () => {
  it("keeps the first beat before the coda on the return", () => {
    const order = sequence(Array(62).fill({}), 1, 62, true, true, true)
    expect(order).toHaveLength(78)
    expect(order[38]).toEqual({ bar: 5, cut: false })
    expect(order[53]).toEqual({ bar: 20, cut: true })
    expect(order[54].bar).toBe(39)
  })
  it("plays a selected range without extra measures", () => {
    expect(sequence(Array(38).fill({}), 36, 38, true, true, true).map((m) => m.bar)).toEqual([36, 37, 38])
    expect(sequence(Array(39).fill({}), 38, 39, true, false, true).map((m) => m.bar)).toEqual([38, 39])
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

function bars(m: Signs[], repeats = true, ds = true, from = 1) {
  return sequence(m, from, m.length, repeats, ds).map((v) => v.bar)
}
it("repeats from the start or an explicit sign, respecting ranges", () => {
  expect(bars([{}, { times: 2 }, {}, { times: 2 }])).toEqual([1, 2, 1, 2, 3, 4, 3, 4])
  expect(bars([{}, { start: true }, { times: 3 }])).toEqual([1, 2, 3, 2, 3, 2, 3])
  expect(bars([{}, {}, { times: 2 }], true, true, 2)).toEqual([2, 3])
})
it("observes numbered endings and repeat counts", () => {
  expect(
    bars([{ start: true }, { ending: [1] }, { close: true, times: 2 }, { ending: [2], close: true }, {}]),
  ).toEqual([1, 2, 3, 1, 4, 5])
  expect(bars([{ start: true }, { start: true }, { times: 2 }, { times: 2 }])).toEqual([
    1, 2, 3, 2, 3, 4, 1, 2, 3, 2, 3, 4,
  ])
})
it("switches repeats and D.S. independently and ignores missing targets", () => {
  const m: Signs[] = [{ times: 2 }, { segno: "S" }, { toCoda: "C" }, { ds: "S" }, {}, { coda: "C" }]
  expect(bars(m)).toEqual([1, 1, 2, 3, 4, 2, 3, 6])
  expect(bars(m, false)).toEqual([1, 2, 3, 4, 2, 3, 6])
  expect(bars(m, true, false)).toEqual([1, 1, 2, 3, 4, 5, 6])
  expect(bars(m, false, false)).toEqual([1, 2, 3, 4, 5, 6])
  expect(bars(m, true, true, 3)).toEqual([3, 4, 5, 6])
  expect(bars([{ fine: true }, { dc: true }, {}])).toEqual([1, 2, 1])
})
it("keeps a range playable when it begins inside the second ending", () => {
  const marks: Signs[] = [
    { start: true },
    { ending: [1], times: 2, close: true },
    { ending: [2], close: true },
    {},
  ]
  expect(bars(marks, true, true, 3)).toEqual([3, 4])
  expect(bars(marks, true, true, 1)).toEqual([1, 2, 1, 3, 4])
})

it("sounds a tie once within a measure and across it but reattacks after a jump", () => {
  const a = { beat: 0, bar: 1, duration: 2, voice: "1", step: "C", alter: 0, octave: 4 } as Hit
  const b = { ...a, beat: 2, tied: true },
    c = { ...b, bar: 2, beat: 0 }
  const score = {
    bars: [
      { beats: 4, hits: [a, b] },
      { beats: 4, hits: [c] },
    ],
  } as Score
  const order = [
    { bar: 1, cut: false },
    { bar: 2, cut: false },
  ]
  expect(tiedLength(score, order, 0, a, 0, 4)).toBe(6)
  expect(tiedLength(score, order, 0, b, 0, 4)).toBe(0)
  expect(tiedLength(score, order, 1, c, 1, 4)).toBe(0)
  expect(tiedLength(score, order, 1, c, 0, 4)).toBe(2)
  expect(tiedLength(score, order.slice(0, 1), 0, a, 0, 4)).toBe(4)
})

it("plays the coda after an orphan first ending in a scanned percussion part", () => {
  const m: Signs[] = Array.from({ length: 44 }, () => ({}))
  m[16] = { start: true }
  m[32] = { ending: [1] }
  m[35] = { times: 2, close: true }
  m[36] = { ending: [2], close: true }
  m[39] = { ending: [1] }
  expect(bars(m).slice(-9)).toEqual([32, 37, 38, 39, 40, 41, 42, 43, 44])
})
