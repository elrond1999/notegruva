import { describe, it, expect } from "vitest"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { detectWithVision } from "../vlm-tasks/index.js"
import { hasPrivateFixtures, privateFixtures } from "../../../../test-support/private-fixtures.js"

const FIXTURES_DIR = privateFixtures(path.resolve(import.meta.dirname, "fixtures"))

describe("claude vision ocr", () => {
  it.skipIf(!hasPrivateFixtures)("detects bass clef and text on baritone sheet music", async () => {
    if (!process.env.ANTHROPIC_API_KEY) {
      console.log("Skipping: ANTHROPIC_API_KEY not set")
      return
    }

    const imagePath = path.join(FIXTURES_DIR, "baritone-bass-clef.png")
    const buffer = await readFile(imagePath)

    const result = await detectWithVision(buffer)

    expect(result).not.toBeNull()
    const text = result!.toLowerCase()

    // Should detect the instrument name
    expect(text).toContain("baritone")

    // Should detect the bass clef symbol
    expect(text).toContain("[bass-clef]")

    // Should detect rehearsal/section text
    expect(text).toMatch(/jingle bells/i)
  }, 30_000)

  it("returns null when ANTHROPIC_API_KEY is not set", async () => {
    const originalKey = process.env.ANTHROPIC_API_KEY
    delete process.env.ANTHROPIC_API_KEY
    try {
      const buffer = Buffer.from("fake png data")
      const result = await detectWithVision(buffer)
      expect(result).toBeNull()
    } finally {
      if (originalKey) process.env.ANTHROPIC_API_KEY = originalKey
    }
  })
})
