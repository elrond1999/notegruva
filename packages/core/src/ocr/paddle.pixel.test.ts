import { describe, it, expect } from "vitest"
import path from "node:path"
import { splitPdf } from "../pdf/index.js"
import { scan } from "./index.js"
import { hasFixtures, privateFixtures } from "../../../../test-support/private-fixtures.js"

const FIXTURES_DIR = privateFixtures(path.resolve(import.meta.dirname, "fixtures"))
const singlePagePdf = path.join(FIXTURES_DIR, "single-page.pdf")
const festtogCover = path.join(
  privateFixtures(path.resolve(import.meta.dirname, "..", "clean", "fixtures")),
  "cover-festtog-perfect.png",
)

describe("paddle ocr", () => {
  it.skipIf(!hasFixtures(singlePagePdf))("extracts raw text from single-page sheet music pdf", async () => {
    const pdfPath = singlePagePdf
    const [pngPath] = await splitPdf(pdfPath)

    const raw = await scan(pngPath)

    expect(raw.toLowerCase()).toContain("on broadway")
    expect(raw.toLowerCase()).toContain("jerry nowak")
    expect(raw.toLowerCase()).toContain("cynthia weil, mike stoller")
  }, 120_000)

  it.skipIf(!hasFixtures(festtogCover))("recognizes Norwegian diacritics in body text on a Norwegian cover page", async () => {
    const coverPath = festtogCover

    const raw = await scan(coverPath)

    // "næss" (composer "Carl-Andreas Næss") proves æ decodes on body text under
    // Latin v5 — the English default would have dropped it. The fixture also
    // contains "GÅR" in a bold uppercase title, but the mobile recognition
    // model drops the ring on stylized title typography; that gap is tracked
    // separately in docs/ideas/package-swaps-fly.md.
    expect(raw.toLowerCase()).toContain("næss")
  }, 120_000)
})
