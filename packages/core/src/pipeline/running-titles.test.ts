import { describe, expect, it } from "vitest"
import { runningTitles } from "./running-titles.js"

const HEIGHT = 1000
/** A line at a share of the page height. */
const at = (share: number, text: string) => ({ text, centerY: share * HEIGHT })

describe("runningTitles", () => {
  it("reads the footer line and takes the page number off", () => {
    expect(runningTitles([at(0.97, "Mambo - 2")], HEIGHT)).toEqual(["Mambo"])
    expect(runningTitles([at(0.96, "A Home Alone Christmas · 4")], HEIGHT)).toEqual(["A Home Alone Christmas"])
    expect(runningTitles([at(0.98, "Themes from Jurassic Park – Page 3")], HEIGHT)).toEqual([
      "Themes from Jurassic Park",
    ])
  })

  it("reads the header line, also with the number first", () => {
    expect(runningTitles([at(0.04, "2 - Mambo")], HEIGHT)).toEqual(["Mambo"])
    expect(runningTitles([at(0.06, "4 - TVs Julafton - Percussion")], HEIGHT)).toEqual(["TVs Julafton - Percussion"])
  })

  it("leaves out the lines between the header and the footer", () => {
    const lines = [at(0.11, "Mambo - 2"), at(0.5, "Loch Lomond"), at(0.87, "Rail Riffs - 3")]
    expect(runningTitles(lines, HEIGHT)).toEqual([])
  })

  it("reads the edges of the two bands", () => {
    expect(runningTitles([at(0.1, "Mambo - 2"), at(0.88, "Rail Riffs - 3")], HEIGHT)).toEqual(["Mambo", "Rail Riffs"])
  })

  it("drops what is no title: a part label, a marking in the last staff, a bare page number", () => {
    const lines = [at(0.03, "Flute - 2"), at(0.05, "Allegro - 3"), at(0.96, "cresc. - 3"), at(0.97, "- 2 -"), at(0.98, "3")]
    expect(runningTitles(lines, HEIGHT)).toEqual([])
  })

  it("drops a line with no page number: the number is what makes it a running title", () => {
    // A title the parser missed, a playing instruction over the first staff
    // and an exercise's heading all stand at the top of a page too.
    const lines = [at(0.04, "Highlights from Frozen"), at(0.06, "(stagger breathing)"), at(0.08, "Flexibility 3"), at(0.97, "Mambo")]
    expect(runningTitles(lines, HEIGHT)).toEqual([])
  })

  it("keeps each title once, as first printed", () => {
    const lines = [at(0.04, "2 - MAMBO"), at(0.97, "Mambo - 2"), at(0.98, "Rail Riffs - 2")]
    expect(runningTitles(lines, HEIGHT)).toEqual(["MAMBO", "Rail Riffs"])
  })

  it("keeps a number that is part of the title", () => {
    expect(runningTitles([at(0.97, "Symphony No. 5 - 2")], HEIGHT)).toEqual(["Symphony No. 5"])
    expect(runningTitles([at(0.97, "17. mai - 2")], HEIGHT)).toEqual(["17. mai"])
  })

  it("returns nothing when the page height is unknown", () => {
    expect(runningTitles([at(0.97, "Mambo - 2")], 0)).toEqual([])
  })
})
