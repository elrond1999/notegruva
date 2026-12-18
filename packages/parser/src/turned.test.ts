import { describe, it, expect } from "vitest"
import { turnedStaffLabels } from "./turned.js"
import { parse } from "./parse.js"

/** The first score page of "That's Entertainment" (Bill Moffit's Soundpower
 *  Series), read by the turned passes on 2026-12-12: the wind staves'
 *  labels, printed on their side, read with the page turned 90°. The other
 *  two passes read only music as letters. */
const TURNED_SCORE_LINES = [
  "BASS BAR. TROMBONES HORNS",
  "CORNETS",
  "Eb SAXES CLARS FL.",
  "ω N  TRP. TEN. ALTO N PIC.",
  "s 000 Hpv",
  "4 llo.",
  "O  1 SSS NN ALO SASS ENN  T 93 N SOOSS 2 3 - 2 I",
  "SONS SORRRRS SHLOOOR RS",
]

/** What the page's own OCR read: the title, credits and the three percussion
 *  labels below the system, the only labels printed across. */
const ACROSS_LINES = [
  "BILL MOFFIT'S",
  "SOUNDPOWER SERIES",
  "THAT'S",
  "ENTERTAINMENT",
  "and ARTHUR SCHWARTZ",
  "Arranged By BILL MOFFIT",
  "FIELD DRUMS",
  "4 Pitch Bongo-timbale Cluster",
  "3 PITCH TIMP-TOMS",
]

describe("turnedStaffLabels", () => {
  it("reads several labels that OCR read as one line", () => {
    const names = new Set(turnedStaffLabels(TURNED_SCORE_LINES).map((e) => e.name))
    expect(names).toEqual(new Set(["tuba", "trombone", "horn", "cornet", "saxophone", "flute"]))
  })

  it("takes nothing from noise that names fewer than three instruments", () => {
    expect(turnedStaffLabels(["SOOSS SOONS SORRSS", "Horn", "2 e Fl"])).toEqual([])
  })

  it("takes nothing from a percussion part's equipment", () => {
    expect(turnedStaffLabels(["Snare Drum", "Cymbals", "Timpani"])).toEqual([])
  })
})

describe("parse with turned lines", () => {
  const text = ACROSS_LINES.join("\n")

  it("is a drums part without them", () => {
    expect(parse(text, undefined, undefined, { text }).pageType).toBe("instrument")
  })

  it("is a score page with them, naming the wind staves too", () => {
    const result = parse(text, undefined, undefined, { text, turnedLines: TURNED_SCORE_LINES })
    expect(result.pageType).toBe("score")
    expect(result.instruments.map((e) => e.name)).toEqual(expect.arrayContaining(["horn", "cornet", "flute"]))
  })

  it("stays an instrument list when the page prints one", () => {
    const list = ["Instrumentation", "Flute", "Clarinet", "Trumpet", "Horn", "Trombone"].join("\n")
    const result = parse(list, undefined, undefined, { text: list, turnedLines: TURNED_SCORE_LINES })
    expect(result.pageType).toBe("overview")
  })
})
