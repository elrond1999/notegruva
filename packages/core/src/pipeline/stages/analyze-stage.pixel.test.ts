import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { executeAnalyzeStage } from "./analyze-stage.js"
import { executeExtractStage } from "./extract-stage.js"
import { orient } from "../../orient/index.js"
import { clean } from "../../clean/index.js"
import { hasFixtures, privateFixtures } from "../../../../../test-support/private-fixtures.js"

// The one analyze test that runs real OCR on a page image. It lives in a
// `.pixel.` file so CI runs it with the other slow image tests, and the rest
// of the analyze tests (analyze-stage.test.ts) stay fast.
const FIXTURES_DIR = privateFixtures(path.resolve(import.meta.dirname, "fixtures"))
const overviewPage = path.join(FIXTURES_DIR, "den-store-stjerna-overview.png")

describe("overview instrument detection from real OCR", () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.ANTHROPIC_API_KEY
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it.skipIf(!hasFixtures(overviewPage))("finds 25 voices on den-store-stjerna conductor score", { timeout: 120_000 }, async () => {
    // Run the full file pipeline (orient → clean → extract) to match
    // what the live application does — not just extract on the raw image.
    const rawBuf = await readFile(overviewPage)
    const { outputBuffer: orientedBuf, analysis: orientAnalysis } = await orient(rawBuf)
    const { outputBuffer: cleanedBuf } = orientAnalysis.isBlank
      ? { outputBuffer: orientedBuf }
      : await clean(orientedBuf)
    const extract = await executeExtractStage({ cleanedBuffer: cleanedBuf })

    const result = await executeAnalyzeStage({
      files: [{
        fileId: "overview-1",
        ocrText: extract.ocrText,
        lines: extract.lines,
        rawLines: extract.rawLines,
        pageHeight: extract.pageHeight,
        isDuplicate: false,
        imageHash: extract.imageHash,
      }],
    })

    // The page is the first page of the full score: staff labels down the
    // left margin and "Score" at the top
    const page = result.pages.find((p) => p.fileId === "overview-1")
    expect(page?.pageType).toBe("score")

    // Must find all 25 distinct voices from the conductor score
    expect(result.overviewInstruments).toHaveLength(25)

    // Verify every expected canonical instrument is present (by name)
    const foundNames = new Set(result.overviewInstruments.map((i) => i.name))
    const expectedNames = [
      "flute", "oboe", "bassoon",
      "clarinet", "bass clarinet",
      "alto sax", "tenor sax", "baritone sax",
      "trumpet", "horn",
      "trombone", "bass trombone",
      "baritone", "tuba", "timpani",
      "bells", "percussion",
    ]
    for (const name of expectedNames) {
      expect(foundNames, `missing instrument: ${name}`).toContain(name)
    }

    // Verify correct voice counts per instrument
    const countByName = new Map<string, number>()
    for (const inst of result.overviewInstruments) {
      countByName.set(inst.name, (countByName.get(inst.name) ?? 0) + 1)
    }
    expect(countByName.get("clarinet")).toBe(3)     // Clarinet 1, 2, 3
    expect(countByName.get("trumpet")).toBe(3)      // Trumpet 1, 2, 3
    expect(countByName.get("horn")).toBe(3)          // Horn 1, 2, 3
    expect(countByName.get("trombone")).toBe(2)      // Trombone 1, 2
    expect(countByName.get("alto sax")).toBe(2)      // Alto Sax 1, 2

    // No spurious high voice numbers from measure/rehearsal marks
    for (const inst of result.overviewInstruments) {
      expect(inst.voice, `spurious voice ${inst.voice} on ${inst.name}`).toBeLessThanOrEqual(5)
    }
  })
})
