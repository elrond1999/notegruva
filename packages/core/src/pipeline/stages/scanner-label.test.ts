import { describe, expect, it, vi } from "vitest"
import { scannerLabel } from "./scanner-label.js"

const image = Buffer.from("header")
const line = (text: string, mean = 0.98) => ({ text, mean, box: [[0,0],[50,0],[50,20],[0,20]] })

describe("scanner header rescue", () => {
  it("supplies an explicit label through a stamp", async () => {
    expect(await scannerLabel(image, ["March"], async () => [line("2. FLUTE")])).toEqual({ text: "2. FLUTE" })
  })
  it("restores a damaged transposition only for the same part and voice", async () => {
    const damaged = "L. TROMBONE i 0 Ba "
    const read = async () => [line("1. TROMBONE in Bb")]
    expect(await scannerLabel(image, [damaged], read)).toEqual({ text: "1. TROMBONE in Bb", replace: damaged })
    for (const label of ["2. Trombone i Ba", "1. Cornet i Ba", "1. Trombone in Eb"]) {
      expect(await scannerLabel(image, [label], read)).toBeUndefined()
    }
  })
  it("does not reread or replace an identified part or score", async () => {
    const read = vi.fn(async () => [line("2. FLUTE")])
    for (const label of ["1. Trumpet", "Conductor", "CHOIR"]) {
      expect(await scannerLabel(image, [label], read)).toBeUndefined()
    }
    expect(read).not.toHaveBeenCalled()
  })
  it("rejects doubtful, shared, multiple and score labels", async () => {
    for (const lines of [[line("Flute", 0.8)], [line("Flute/Oboe")],
      [line("1. Horn"), line("2. Horn")], [line("Full Score"), line("Flute")]]) {
      expect(await scannerLabel(image, [], async () => lines)).toBeUndefined()
    }
  })
})
