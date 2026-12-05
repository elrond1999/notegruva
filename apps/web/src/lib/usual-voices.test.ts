import { describe, expect, it } from "vitest"
import { LIBRARY_MIN_SETS, USUAL_MIN_SETS, usualVoicesFrom, type LibraryVoiceRow } from "@/lib/usual-voices"

const row = (name: string, sets: number, more: Partial<LibraryVoiceRow> = {}): LibraryVoiceRow => ({
  name,
  key: "",
  voice: 1,
  clef: null,
  sets,
  ...more,
})

const listed = (rows: LibraryVoiceRow[], librarySets: number) =>
  usualVoicesFrom(rows, librarySets)
    .filter((v) => v.listed)
    .map((v) => `${v.name} ${v.voice}`)

describe("usualVoicesFrom", () => {
  const big = LIBRARY_MIN_SETS + 10

  it("lists the voices on pages in enough of the band's sets", () => {
    const rows = [row("bells", 27), row("clarinet", 51, { key: "Bb", voice: 2 }), row("chimes", USUAL_MIN_SETS - 1)]
    expect(listed(rows, big)).toEqual(["bells 1", "clarinet 2"])
  })

  it("leaves out shared parts and voices made by hand", () => {
    const rows = [row("oboe+bells", 9), row("bass line reinforcement", 9), row("tuba", 9)]
    expect(listed(rows, big)).toEqual(["tuba 1"])
  })

  it("takes the key most sets have and counts the sets of every key", () => {
    const voices = usualVoicesFrom([row("horn", 3, { key: "F" }), row("horn", 1, { key: "Eb" })], big)
    expect(voices.find((v) => v.name === "horn")).toMatchObject({ key: "F", sets: 4, listed: true })
  })

  it("keeps the catalog for a search when the band has a library", () => {
    const voices = usualVoicesFrom([row("tuba", 9)], big)
    expect(voices.find((v) => v.name === "timpani")).toMatchObject({ voice: 1, sets: null, listed: false })
    expect(voices.filter((v) => v.name === "tuba")).toHaveLength(1)
  })

  it("lists the catalog for a band with too few sets to tell", () => {
    const voices = usualVoicesFrom([row("tuba", 3)], LIBRARY_MIN_SETS - 1)
    expect(voices.every((v) => v.listed && v.sets === null)).toBe(true)
    expect(voices.map((v) => v.name)).toEqual(expect.arrayContaining(["tuba", "bells", "clarinet"]))
    expect(voices.some((v) => v.name.includes("+"))).toBe(false)
  })
})
