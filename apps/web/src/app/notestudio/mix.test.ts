import { expect, it } from "vitest"
import { seat } from "./mix"
import { smoothLoop } from "./samples"
it("places brass and woodwind on opposite sides and keeps bass near center", () => {
  expect(seat("1. kornett i B", "Kornett").pan).toBeLessThan(0)
  expect(seat("Klarinett i Ess", "Klarinett").pan).toBeGreaterThan(0)
  expect(Math.abs(seat("Bass i Ess", "Bass").pan)).toBeLessThan(0.15)
})
it("joins sustained notes on both channels without changing the attack", () => {
  const channels = [0, 1].map((i) => Float32Array.from({ length: 88200 }, (_, j) => Math.sin(j * 0.072 + i)))
  const original = channels[0].slice(0, 15000)
  const loop = smoothLoop(channels, 44100, 69)
  for (const c of channels)
    expect(c[Math.round(loop.loopEnd * 44100) - 1]).toBeCloseTo(c[Math.round(loop.loopStart * 44100) - 1], 6)
  expect(channels[0].slice(0, 15000)).toEqual(original)
})
