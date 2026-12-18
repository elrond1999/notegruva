import { describe, it, expect } from "vitest"
import { readFile } from "node:fs/promises"
import path from "node:path"
import sharp from "sharp"
import { detectMusicalSymbols, formatDetectionTokens } from "./clef-detect.js"
import { matchTemplateInROI, matchTemplateMultiScale } from "@notegruva/image"
import { hasFixtures, privateFixtures } from "../../../test-support/private-fixtures.js"

const FIXTURES_DIR = privateFixtures(path.resolve(import.meta.dirname, "fixtures"))
const TEMPLATES_DIR = path.resolve(import.meta.dirname, "templates")
const baritoneBassClef = path.join(FIXTURES_DIR, "baritone-bass-clef.png")
const baritoneBassClefPage2 = path.join(FIXTURES_DIR, "baritone-bass-clef-page-2.png")
const trumpetTrebleClef = path.join(FIXTURES_DIR, "trumpet-treble-clef.png")

describe("NCC template matching", () => {
  it("finds a template placed at a known location in synthetic data", () => {
    const imgW = 100
    const imgH = 100
    const image = new Uint8Array(imgW * imgH).fill(255) // white background

    // Create a template with variation (checkerboard pattern)
    const tplW = 10
    const tplH = 10
    const template = new Uint8Array(tplW * tplH)
    for (let y = 0; y < tplH; y++) {
      for (let x = 0; x < tplW; x++) {
        template[y * tplW + x] = (x + y) % 2 === 0 ? 0 : 200
      }
    }

    // Place same pattern at position (30, 40) in the image
    for (let y = 0; y < tplH; y++) {
      for (let x = 0; x < tplW; x++) {
        image[(40 + y) * imgW + (30 + x)] = template[y * tplW + x]
      }
    }

    const result = matchTemplateInROI(
      image, imgW, imgH,
      template, tplW, tplH,
      0, 0, imgW, imgH,
    )

    expect(result.x).toBe(30)
    expect(result.y).toBe(40)
    expect(result.score).toBeGreaterThan(0.99)
  })

  it("returns low score when template is not present", () => {
    const imgW = 100
    const imgH = 100
    const image = new Uint8Array(imgW * imgH).fill(255)

    // Template has a pattern that doesn't exist in the image
    const tplW = 10
    const tplH = 10
    const template = new Uint8Array(tplW * tplH)
    for (let i = 0; i < tplW * tplH; i++) {
      template[i] = i % 2 === 0 ? 0 : 255
    }

    const result = matchTemplateInROI(
      image, imgW, imgH,
      template, tplW, tplH,
      0, 0, imgW, imgH,
    )

    // Uniform image → NCC should be 0 (no correlation)
    expect(result.score).toBeLessThan(0.1)
  })
})

describe("isolated F clef template matching", () => {
  const fClefFixtures = [
    "f-clef-1.png",
    "f-clef-2.png",
    "f-clef-3.png",
    "f-clef-4.png",
  ]

  for (const fixture of fClefFixtures) {
    const fixturePath = path.join(FIXTURES_DIR, fixture)
    it.skipIf(!hasFixtures(fixturePath))(`bass-clef template scores highest on ${fixture}`, async () => {
      const imageBuf = await readFile(fixturePath)

      // Normalize to ~60px height (close to template sizes) like the real
      // pipeline does when it crops a staff-system ROI
      const TARGET_H = 60
      const meta = await sharp(imageBuf).metadata()
      const scale = TARGET_H / (meta.height ?? TARGET_H)
      const w = Math.round((meta.width ?? TARGET_H) * scale)
      const h = TARGET_H

      const grayBuf = await sharp(imageBuf)
        .resize(w, h)
        .grayscale()
        .raw()
        .toBuffer()
      const gray = new Uint8Array(grayBuf.buffer, grayBuf.byteOffset, grayBuf.length)

      const clefTemplates = [
        { name: "bass", file: "bass-clef.png" },
        { name: "treble", file: "treble-clef.png" },
        { name: "c", file: "c-clef.png" },
        { name: "percussion", file: "percussion-clef.png" },
      ]

      const scores: Array<{ name: string; score: number }> = []
      for (const { name, file } of clefTemplates) {
        const tplBuf = await readFile(path.join(TEMPLATES_DIR, file))
        const result = await matchTemplateMultiScale(
          gray, w, h, tplBuf,
          0, 0, w, h,
          undefined, true,
        )
        scores.push({ name, score: result.score })
      }

      scores.sort((a, b) => b.score - a.score)
      expect(scores[0].name).toBe("bass")
      expect(scores[0].score).toBeGreaterThan(0.3)
    })
  }
})

describe("isolated G clef template matching", () => {
  const gClefFixtures = ["g-clef-1.png"]

  for (const fixture of gClefFixtures) {
    const fixturePath = path.join(FIXTURES_DIR, fixture)
    it.skipIf(!hasFixtures(fixturePath))(`treble-clef template scores highest on ${fixture}`, async () => {
      const imageBuf = await readFile(fixturePath)

      const TARGET_H = 60
      const meta = await sharp(imageBuf).metadata()
      const scale = TARGET_H / (meta.height ?? TARGET_H)
      const w = Math.round((meta.width ?? TARGET_H) * scale)
      const h = TARGET_H

      const grayBuf = await sharp(imageBuf)
        .resize(w, h)
        .grayscale()
        .raw()
        .toBuffer()
      const gray = new Uint8Array(grayBuf.buffer, grayBuf.byteOffset, grayBuf.length)

      const clefTemplates = [
        { name: "bass", file: "bass-clef.png" },
        { name: "treble", file: "treble-clef.png" },
        { name: "c", file: "c-clef.png" },
        { name: "percussion", file: "percussion-clef.png" },
      ]

      const scores: Array<{ name: string; score: number }> = []
      for (const { name, file } of clefTemplates) {
        const tplBuf = await readFile(path.join(TEMPLATES_DIR, file))
        const result = await matchTemplateMultiScale(
          gray, w, h, tplBuf,
          0, 0, w, h,
          undefined, true,
        )
        scores.push({ name, score: result.score })
      }

      scores.sort((a, b) => b.score - a.score)
      expect(scores[0].name).toBe("treble")
      expect(scores[0].score).toBeGreaterThan(0.3)
    })
  }
})

// TODO: c-clef discrimination margin is tight (0.39 vs 0.38 for treble) —
// add more fixture images with different engraving styles to ensure robustness.
describe("isolated C clef template matching", () => {
  const cClefFixtures = ["c-clef-1.png"]

  for (const fixture of cClefFixtures) {
    const fixturePath = path.join(FIXTURES_DIR, fixture)
    it.skipIf(!hasFixtures(fixturePath))(`c-clef template scores highest on ${fixture}`, async () => {
      const imageBuf = await readFile(fixturePath)

      const TARGET_H = 60
      const meta = await sharp(imageBuf).metadata()
      const scale = TARGET_H / (meta.height ?? TARGET_H)
      const w = Math.round((meta.width ?? TARGET_H) * scale)
      const h = TARGET_H

      const grayBuf = await sharp(imageBuf)
        .resize(w, h)
        .grayscale()
        .raw()
        .toBuffer()
      const gray = new Uint8Array(grayBuf.buffer, grayBuf.byteOffset, grayBuf.length)

      const clefTemplates = [
        { name: "bass", file: "bass-clef.png" },
        { name: "treble", file: "treble-clef.png" },
        { name: "c", file: "c-clef.png" },
        { name: "percussion", file: "percussion-clef.png" },
      ]

      const scores: Array<{ name: string; score: number }> = []
      for (const { name, file } of clefTemplates) {
        const tplBuf = await readFile(path.join(TEMPLATES_DIR, file))
        const result = await matchTemplateMultiScale(
          gray, w, h, tplBuf,
          0, 0, w, h,
          undefined, true,
        )
        scores.push({ name, score: result.score })
      }

      scores.sort((a, b) => b.score - a.score)
      expect(scores[0].name).toBe("c")
      expect(scores[0].score).toBeGreaterThan(0.3)
    })
  }
})

describe("isolated percussion clef template matching", () => {
  const percClefFixtures = ["perc-clef-1.png"]

  for (const fixture of percClefFixtures) {
    const fixturePath = path.join(FIXTURES_DIR, fixture)
    it.skipIf(!hasFixtures(fixturePath))(`percussion-clef template scores highest on ${fixture}`, async () => {
      const imageBuf = await readFile(fixturePath)

      const TARGET_H = 60
      const meta = await sharp(imageBuf).metadata()
      const scale = TARGET_H / (meta.height ?? TARGET_H)
      const w = Math.round((meta.width ?? TARGET_H) * scale)
      const h = TARGET_H

      const grayBuf = await sharp(imageBuf)
        .resize(w, h)
        .grayscale()
        .raw()
        .toBuffer()
      const gray = new Uint8Array(grayBuf.buffer, grayBuf.byteOffset, grayBuf.length)

      const clefTemplates = [
        { name: "bass", file: "bass-clef.png" },
        { name: "treble", file: "treble-clef.png" },
        { name: "c", file: "c-clef.png" },
        { name: "percussion", file: "percussion-clef.png" },
      ]

      const scores: Array<{ name: string; score: number }> = []
      for (const { name, file } of clefTemplates) {
        const tplBuf = await readFile(path.join(TEMPLATES_DIR, file))
        const result = await matchTemplateMultiScale(
          gray, w, h, tplBuf,
          0, 0, w, h,
          undefined, true,
        )
        scores.push({ name, score: result.score })
      }

      scores.sort((a, b) => b.score - a.score)
      expect(scores[0].name).toBe("percussion")
      expect(scores[0].score).toBeGreaterThan(0.3)
    })
  }
})

describe("clef detection", () => {
  it.skipIf(!hasFixtures(baritoneBassClef))("detects bass clef on baritone fixture", { timeout: 30_000 }, async () => {
    const imagePath = baritoneBassClef
    const buffer = await readFile(imagePath)

    const result = await detectMusicalSymbols(buffer)

    expect(result.clef).not.toBeNull()
    expect(result.clef!.clef).toBe("bass")
    expect(result.clef!.confidence).toBeGreaterThan(0.3)
    expect(result.confident).toBe(true)

    // Should also detect the key signature (1 flat = F major)
    expect(result.keySignature).not.toBeNull()
    expect(result.keySignature!.key).toBe("F")

    // Token format should match Vision output
    const tokens = formatDetectionTokens(result)
    expect(tokens).toContain("[bass-clef]")
    expect(tokens).toContain("[key:F]")
  })

  it.skipIf(!hasFixtures(baritoneBassClefPage2))("detects bass clef on a part-page 2 where edge ranking is unreliable", { timeout: 30_000 }, async () => {
    // Real scan from Christmas Joy / Baritone (Bass Clef) page 2. Edge-based
    // ranking flipped the per-system winner to treble on two of three systems
    // even though every system's grayscale winner was bass — only 1/3 voted
    // bass on edges, so the old consensus check dropped `confident` to false.
    // The per-system gray vote (alongside the edge vote) restores the bass
    // majority.
    const imagePath = baritoneBassClefPage2
    const buffer = await readFile(imagePath)

    const result = await detectMusicalSymbols(buffer)

    expect(result.clef).not.toBeNull()
    expect(result.clef!.clef).toBe("bass")
    expect(result.confident).toBe(true)
  })

  it.skipIf(!hasFixtures(trumpetTrebleClef))("detects treble clef on a densely-engraved trumpet part", { timeout: 30_000 }, async () => {
    // The trumpet 2 part has short staff systems (~48-52px at analysis
    // resolution). Before the ROI vertical-padding fix, the treble template
    // (30x70) could not fit at any scale and the bass template (40x44) won
    // by default — every treble instrument across the den-store-stjerna
    // upload came back tagged as bass clef.
    const imagePath = trumpetTrebleClef
    const buffer = await readFile(imagePath)

    const result = await detectMusicalSymbols(buffer)

    expect(result.clef).not.toBeNull()
    expect(result.clef!.clef).toBe("treble")
    expect(result.confident).toBe(true)
  })

  it("returns null clef for a blank/near-blank image", async () => {
    // Create a mostly white image
    const buf = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 255, g: 255, b: 255 } },
    }).png().toBuffer()

    const result = await detectMusicalSymbols(buf)

    // No staff systems → should not be confident
    expect(result.confident).toBe(false)
  })

  it("formats detection tokens correctly", () => {
    expect(formatDetectionTokens({
      clef: { clef: "bass", confidence: 0.8 },
      keySignature: { key: "Bb", confidence: 0.7 },
      confident: true,
    })).toBe("[bass-clef] [key:Bb]")

    expect(formatDetectionTokens({
      clef: { clef: "treble", confidence: 0.9 },
      keySignature: null,
      confident: true,
    })).toBe("[treble-clef]")

    expect(formatDetectionTokens({
      clef: { clef: "c", confidence: 0.7 },
      keySignature: null,
      confident: true,
    })).toBe("[c-clef]")

    expect(formatDetectionTokens({
      clef: { clef: "percussion", confidence: 0.6 },
      keySignature: null,
      confident: true,
    })).toBe("[percussion-clef]")

    expect(formatDetectionTokens({
      clef: null,
      keySignature: null,
      confident: false,
    })).toBe("")
  })
})
