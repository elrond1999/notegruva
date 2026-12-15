import { describe, expect, it, vi } from "vitest"
import { scannerLabel } from "./scanner-label.js"

const image = Buffer.from("header")
const line = (text: string, mean = 0.98) => ({ text, mean, box: [[0,0],[50,0],[50,20],[0,20]] })

describe("scanner header rescue", () => {
  it("supplies an explicit label through a stamp", async () => {
    expect(await scannerLabel(image, ["March"], async () => [line("2. FLUTE")])).toBe("2. FLUTE")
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
