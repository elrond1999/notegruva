import { describe, it, expect } from "vitest"
import type { Bar, Hit, Score } from "./score"
import { unequalBars, agreement, compareLine, parallelChecks, reviewKey, sounding } from "./ensemble"
const note = { step: "C", octave: 5, alter: 0, beat: 0, duration: 1, voice: "1" } as Hit
function bar(patch: Partial<Hit> = {}): Bar {
  return { hits: [{ ...note, ...patch }], issue: false, beats: 4, check: false }
}
function line(name: string, transpose: number, bars: Bar[]) {
  return { name, transpose, score: { bars } as Score, sound: "Kornett" }
}
describe("ensemble cross-checks", () => {
  it("reports each unequal measure once and clears it after correction", () => {
    const a = line("A", 0, [bar(), bar(), bar()])
    const b = line("B", 0, [bar(), { ...bar(), beats: 3 }, { ...bar(), beats: 4.001 }])
    expect(unequalBars([])).toEqual([])
    expect(unequalBars([a, b, b])).toEqual([2])
    b.score.bars[1] = bar()
    expect(unequalBars([a, b])).toEqual([])
  })
  it("compares concert pitches across instruments and registers", () => {
    expect(sounding(bar(), -2)).toBe("B♭4")
    expect(compareLine(bar(), bar({ step: "G" }), -2, 3)).toBe("Samme toner¹")
    expect(compareLine(bar(), bar({ step: "A" }), -2, 3)).toBe("Samme rytme")
    expect(compareLine(bar(), bar({ duration: 2 }), -2, 3)).toBe("")
  })
  it("flags a difference only when the two parts regularly double", () => {
    const a = Array.from({ length: 62 }, () => bar())
    const b = a.map(() => bar({ step: "G" }))
    b[43] = bar({ step: "A" })
    const checks = parallelChecks([line("B", -2, a), line("Ess", 3, b), line("Harmony", 0, a)], "B")
    expect(checks.flat()).toEqual(["Ess"])
    expect(checks[43]).toEqual(["Ess"])
  })
  it("avoids false equivalence for missing bars or percussion", () => {
    const raw = { bars: [bar()] } as Score
    expect(agreement(bar(), raw, 0, 1)).toBe(true)
    expect(agreement(bar(), raw, 0, 2)).toBeNull()
    expect(agreement(bar({ drum: true }), raw, 0, 1)).toBeNull()
    expect(agreement(bar({ rest: true }), raw, 0, 1)).toBe(false)
  })
  it("invalidates approval after pitch or articulation changes", () => {
    expect(reviewKey(bar())).not.toBe(reviewKey(bar({ alter: -1 })))
    expect(reviewKey(bar())).not.toBe(reviewKey(bar({ accent: true })))
  })
})
