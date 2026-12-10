import { describe, expect, it } from "vitest"
import { sheetBackParts, type SheetPart, type SheetSide } from "./sheet-backs.js"

const FRONT = ["Chicken Run", "John Powell", "Tempo di Marcia"]
const BACK = ["Tempo di Valse", "Allegro = 152"]
const part = (name: string, voice = 1): SheetPart => ({ name, voice })

/** One file, its pages in order. */
const file = (
  ...pages: Array<{ lines: string[]; part?: SheetPart; placed?: boolean; notAPart?: boolean }>
): SheetSide<SheetPart>[] =>
  pages.map((p, i) => ({
    fileId: `p${i + 1}`,
    sourceId: "scan",
    pageNumber: i + 1,
    lines: p.lines,
    part: p.part ?? null,
    placed: p.placed ?? false,
    notAPart: p.notAPart ?? false,
  }))
const front = (name: string, voice = 1) => ({ lines: FRONT, part: part(name, voice) })
const back = { lines: BACK }

const read = (sides: SheetSide<SheetPart>[]) =>
  Object.fromEntries([...sheetBackParts(sides, "Chicken Run")].map(([id, p]) => [id, `${p.name} ${p.voice}`]))

describe("sheetBackParts", () => {
  it("gives a back the part of its front, whichever side was fed first", () => {
    expect(read(file(back, front("oboe"), front("trumpet", 2), back, back, front("tuba")))).toEqual({
      p1: "oboe 1",
      p4: "trumpet 2",
      p5: "tuba 1",
    })
  })

  it("forgives a misread letter in the title", () => {
    const misread = { lines: ["Chicken Ruh"], part: part("oboe") }
    expect(read(file(back, misread, back, front("flute"), back, front("tuba")))).toMatchObject({ p1: "oboe 1" })
  })

  it("leaves the whole file alone when one sheet has a title on both sides or on neither", () => {
    const three = [back, front("oboe"), back, front("flute"), back, front("tuba")]
    expect(read(file(...three, front("horn"), front("trombone")))).toEqual({})
    expect(read(file(...three, back, back))).toEqual({})
  })

  it("leaves the whole file alone when a back names another part than its front", () => {
    const other = { lines: ["2nd Bb Clarinet"], part: part("clarinet", 2) }
    expect(read(file(back, front("oboe"), back, front("flute"), other, front("tuba")))).toEqual({})
  })

  it("keeps the rule when a person moved one side to another part", () => {
    const moved = { lines: BACK, part: part("tuba"), placed: true }
    const movedFront = { ...front("horn"), placed: true }
    const named = { lines: ["Trombone"], part: part("trombone") }
    expect(read(file(back, front("oboe"), moved, front("flute"), named, movedFront))).toEqual({ p1: "oboe 1" })
  })

  it("keeps going past a back that names its front's own part, and a front that reads no part", () => {
    const same = { lines: ["Flute - 2"], part: part("flute") }
    expect(read(file(back, front("oboe"), same, front("flute"), back, { lines: FRONT }))).toEqual({ p1: "oboe 1" })
  })

  it("wants three sheets, and counts no cover and no page without its other side", () => {
    const cover = { lines: FRONT, notAPart: true }
    const two = [back, front("oboe"), back, front("flute")]
    expect(read(file(...two))).toEqual({})
    expect(read(file(...two, cover, back))).toEqual({})
    expect(read(file(...two, back))).toEqual({})
  })

  it("does nothing in a set with no title", () => {
    expect(sheetBackParts(file(back, front("oboe"), back, front("flute"), back, front("tuba")), "").size).toBe(0)
  })
})
