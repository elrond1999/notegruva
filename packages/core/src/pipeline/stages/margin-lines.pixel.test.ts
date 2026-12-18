import { describe, expect, it } from "vitest"
import { getImageOps } from "@notegruva/image"
import { detectWithPaddle } from "@notegruva/ocr"
import { marginFingerprints } from "@notegruva/parser"
import { readMarginLines } from "./margin-lines.js"

const WIDTH = 2400
const HEIGHT = 3400
const LINE = "Ordrenummer 000049457 Kari Nordmann 15. aug. 2025 20:45:30 Lisens til 1 utskrift"

/** A white page with the store's line running up one margin, as the store
 *  prints it (read from bottom to top), and a title across the top. */
async function pageWithMarginLine(side: "left" | "right" | "none"): Promise<Buffer> {
  const x = side === "left" ? 50 : WIDTH - 50
  const turn = side === "left" ? -90 : 90
  const margin =
    side === "none"
      ? ""
      : `<text x="${x}" y="${HEIGHT / 2}" font-family="Helvetica" font-size="28" fill="#555" text-anchor="middle" transform="rotate(${turn} ${x} ${HEIGHT / 2})">${LINE}</text>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
    <rect width="100%" height="100%" fill="#fff"/>
    <text x="${WIDTH / 2}" y="200" font-family="Helvetica" font-size="90" text-anchor="middle">Nordstjerna</text>
    ${margin}
  </svg>`
  return getImageOps().toPng(Buffer.from(svg))
}

describe("readMarginLines", () => {
  it("places a line down the page on both sides", async () => {
    const page = await pageWithMarginLine("none")
    // 100 to 500 px into the upright strip.
    const box = [[100, 10], [500, 10], [500, 40], [100, 40]]
    const lines = await readMarginLines(page, async () => [{ text: "Mambo", mean: 1, box }])
    expect(lines).toEqual([
      { text: "Mambo", side: "left", centerY: HEIGHT - 300, height: 400 },
      { text: "Mambo", side: "right", centerY: 300, height: 400 },
    ])
  })

  it("reads the store's line up the left margin, as printed", { timeout: 60_000 }, async () => {
    const lines = await readMarginLines(await pageWithMarginLine("left"), detectWithPaddle)
    const left = lines.filter((l) => l.side === "left").map((l) => l.text).join(" ")
    expect(left).toContain("Kari Nordmann")
    // The line is printed around the middle of the page, and runs along it.
    const box = lines.find((l) => l.text.includes("Ordrenummer"))
    expect(Math.abs((box?.centerY ?? 0) - HEIGHT / 2)).toBeLessThan(HEIGHT * 0.2)
    expect(box?.height ?? 0).toBeGreaterThan(200)
    expect(marginFingerprints(lines)).toEqual(["order:49457"])
  })

  it("reads it on the right margin of a page that was turned upside down", { timeout: 60_000 }, async () => {
    const lines = await readMarginLines(await pageWithMarginLine("right"), detectWithPaddle)
    expect(lines.some((l) => l.side === "right" && l.text.includes("Ordrenummer"))).toBe(true)
    expect(marginFingerprints(lines)).toEqual(["order:49457"])
  })

  it("reads no order number on a page without the line", { timeout: 60_000 }, async () => {
    expect(marginFingerprints(await readMarginLines(await pageWithMarginLine("none"), detectWithPaddle))).toEqual([])
  })
})
