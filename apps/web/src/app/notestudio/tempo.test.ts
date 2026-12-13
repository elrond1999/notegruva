import { it, expect } from "vitest"
import { resolveTempo, tempoGuess } from "./tempo"

it("prefers a printed metronome value over a style estimate", () => {
  expect(resolveTempo([{ words: "March", bpm: 128 }], false).initial).toBe(128)
  expect(tempoGuess("Allegro ♩ = 144")).toBe(144)
  expect(tempoGuess("Marsj")).toBe(120)
  expect(tempoGuess("Andante")).toBe(84)
  expect(resolveTempo([{ words: "", bpm: 0 }], false).initial).toBe(108)
})

it("slows down, accelerates and returns to the selected base tempo", () => {
  const { initial, factors } = resolveTempo(
    ["Medium tempo", "Slower", "accel. poco a poco", "", "Tempo I"].map((words) => ({ words, bpm: 0 })),
    true,
  )
  expect(initial).toBe(124)
  expect(factors).toEqual([1, 0.8, 0.8, 0.9, 1])
})
