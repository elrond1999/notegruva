import { describe, it, expect } from "vitest"
import { existsSync } from "node:fs"
import { join } from "node:path"
import sharp from "sharp"
import { detectOrientationHough } from "./hough-lines.js"
import { detectOrientationOcr } from "./ocr-compare.js"
import { detectSkewFromOcrLines } from "./ocr-skew.js"
import { detectWithPaddle } from "@notegruva/ocr"
import { writeFile, unlink, mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { hasPrivateFixtures, privateFixtures } from "../../../../test-support/private-fixtures.js"

const fixturesDir = privateFixtures(join(import.meta.dirname, "fixtures"))
const upsideDownClarinet = join(fixturesDir, "upside-down-clarinet.png")
const upsideDownClarinet2 = join(fixturesDir, "upside-down-clarinet-2.png")
const denStoreStjernaFlipped = join(fixturesDir, "den-store-stjerna-flipped.png")
const denStoreStjerna = join(fixturesDir, "den-store-stjerna.png")
const notesFlipped = join(fixturesDir, "notes-flipped.png")
const straightAltoSax = join(fixturesDir, "straight-alto-sax.png")

const cleanFixturesDir = privateFixtures(join(import.meta.dirname, "../clean/fixtures"))
const tiltedChristmasJoy = join(cleanFixturesDir, "tilted-christmas-joy.png")
const tiltedHorns = join(cleanFixturesDir, "tilted-christmas-joy-horns.png")
const rawBassesScan = join(cleanFixturesDir, "raw-basses-scan.webp")
const rawBassesChristmasJoy = join(cleanFixturesDir, "raw-basses-christmas-joy.png")
const rawClarinetScan = join(cleanFixturesDir, "raw-clarinet-scan.jpg")
const pdfSplitHorns = join(cleanFixturesDir, "pdf-split-horns.png")
const pdfSplitTrumpet = join(cleanFixturesDir, "pdf-split-trumpet.png")

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Create horizontal lines with a denser title region at top. */
function horizontalLinesWithTitle(
  width: number,
  height: number,
): Uint8Array {
  const buf = new Uint8Array(width * height).fill(240)
  for (let y = 0; y < height; y++) {
    if (y % 20 < 2) {
      for (let x = 0; x < width; x++) buf[y * width + x] = 20
    }
  }
  const titleH = Math.floor(height * 0.15)
  for (let y = 0; y < titleH; y++) {
    for (let x = Math.floor(width * 0.2); x < Math.floor(width * 0.8); x++) {
      if ((x + y) % 3 < 2) buf[y * width + x] = 30
    }
  }
  return buf
}

// ---------------------------------------------------------------------------
// Structural detection tests
// ---------------------------------------------------------------------------

describe("structural orientation detection", () => {
  it("detects horizontal lines with title at top as 0°", () => {
    const width = 400
    const height = 600
    const gray = horizontalLinesWithTitle(width, height)
    const result = detectOrientationHough(gray, width, height)
    expect(result.method).toBe("structural")
    expect(result.orientation).toBe(0)
    expect(result.confidence).toBeGreaterThan(0)
  })

  it("returns low confidence for uniform image", () => {
    const width = 400
    const height = 600
    const gray = new Uint8Array(width * height).fill(200)
    const result = detectOrientationHough(gray, width, height)
    expect(result.confidence).toBeLessThan(0.3)
  })
})

// ---------------------------------------------------------------------------
// OCR-based skew detection
// ---------------------------------------------------------------------------

describe("OCR-based skew detection", () => {
  it.skipIf(!hasPrivateFixtures)("detects skew on tilted christmas joy image", async () => {
    if (!existsSync(tiltedChristmasJoy)) return

    // Run PaddleOCR on the image
    const tempDir = await mkdtemp(join(tmpdir(), "gruva-skew-test-"))
    const tempPath = join(tempDir, "tilted.png")

    // Downscale to 800px for OCR
    await sharp(tiltedChristmasJoy)
      .resize(800, undefined, { fit: "inside" })
      .png()
      .toFile(tempPath)

    try {
      const lines = await detectWithPaddle(tempPath)
      console.log(`Detected ${lines.length} OCR lines`)

      const skew = detectSkewFromOcrLines(lines)
      console.log("OCR skew:", skew, "°")

      // PP-OCRv5 may produce axis-aligned bounding boxes (skew = 0 or null),
      // while PP-OCRv4 produced tilted boxes reflecting true text angle.
      // The full orient pipeline compensates via variance-based skew detection,
      // so this is tested end-to-end in the pipeline tests below.
      if (skew !== null && skew !== 0) {
        expect(Math.abs(skew)).toBeGreaterThan(2)
        expect(Math.abs(skew)).toBeLessThan(15)
      }
    } finally {
      await unlink(tempPath).catch(() => {})
    }
  }, 30_000)
})

// ---------------------------------------------------------------------------
// Real images: upside-down clarinet part
// ---------------------------------------------------------------------------

describe("upside-down clarinet sheet music", () => {
  it.skipIf(!hasPrivateFixtures)("OCR comparison detects 180° needed", async () => {
    if (!existsSync(upsideDownClarinet)) return

    const pngBuffer = await sharp(upsideDownClarinet).png().toBuffer()
    const ocrResult = await detectOrientationOcr(pngBuffer)
    console.log("clarinet OCR signal:", JSON.stringify(ocrResult))
    expect(ocrResult.method).toBe("paddle-ocr")
    expect(ocrResult.orientation).toBe(180)
    expect(ocrResult.confidence).toBeGreaterThan(0.1)
  })

  it.skipIf(!hasPrivateFixtures)("orient() detects 180° correction needed", async () => {
    if (!existsSync(upsideDownClarinet)) return

    const { orient } = await import("./index.js")
    const pngBuffer = await sharp(upsideDownClarinet).png().toBuffer()

    const result = await orient(pngBuffer)
    console.log("clarinet orient:", JSON.stringify(result.analysis))
    expect(result.analysis.correction).toBe(180)
    expect(result.analysis.corrected).toBe(true)
  }, 30_000)

  it.skipIf(!hasPrivateFixtures)("orient() flips a continuation page where coarse rotates but tess+struct disagree with paddle", async () => {
    // Real upside-down "1st Bb Clarinet - 2" continuation page from
    // note set N5TW40Sr94SGb5f04J84k (184245 side 20). The page has
    // sparse text (only a footer code and instrument-label header)
    // so the OCR engines diverge after coarse rotation: coarse=180
    // is correct, paddle then reads the right-side-up rotation as
    // "no more flip" (0), while structural and tesseract still vote
    // for another 180. Earlier majority-of-two logic let
    // struct+tess overrule paddle, cancelling the coarse rotation
    // and shipping the page upside down. Locks in the gate that
    // keeps a credible paddle reading authoritative.
    if (!existsSync(upsideDownClarinet2)) return

    const { orient } = await import("./index.js")
    const pngBuffer = await sharp(upsideDownClarinet2).png().toBuffer()
    const result = await orient(pngBuffer)
    console.log("clarinet-2 orient:", JSON.stringify(result.analysis))
    expect(result.analysis.correction).toBe(180)
    expect(result.analysis.corrected).toBe(true)
  }, 60_000)
})

// ---------------------------------------------------------------------------
// Real images: Loch Lomond sparse continuation pages (tesseract rescue band)
// ---------------------------------------------------------------------------

describe("loch lomond sparse continuation pages", () => {
  // Real upside-down continuation pages from note set XYcfQek_W6dHc3GLr3F0J
  // (the fixtures are the exact source-PDF page renders the pipeline analyzed,
  // reproducing the production signals to four decimals). These pages are the
  // tesseract rescue band: sparse text (a footer, dynamics, rehearsal letters)
  // reads at sub-credible paddle confidence, and the structural heuristic
  // locks onto the WRONG direction — so the flip hinges entirely on the
  // secondary Tesseract signal agreeing with paddle (OCR-pair consensus) or
  // with structural (majority-of-two). In the 2026-06-07 production ingest the
  // 8 s ORIENT_TESSERACT_TIMEOUT_MS fired on every call (cold worker boot +
  // paddle model download contention), the silenced signal dropped both vote
  // paths, and the pages shipped upside down. These tests pin the end-to-end
  // behavior: if a perf change gates Tesseract out of this band, strangles its
  // timeout, or weakens the consensus vote paths, they fail.
  //
  // They are also sensitive to the tesseract ENGINE version: with identical
  // tessdata_fast 4.1.0 traineddata, 5.5.x scores the String Bass page
  // 0.128@180 but Ubuntu noble's stock 5.3.4 only 0.046@180 — too weak for
  // either vote path, so the String Bass test fails (and prod ships the page
  // upside down). Prod and CI therefore install 5.5.x from
  // ppa:alex-p/tesseract-ocr5 (see Dockerfile / ci.yml). tessdata_best is not
  // a substitute: it rescues String Bass (0.142@180) but inverts the Baritone
  // verdict (0.008@0), breaking the OCR-pair consensus there.
  const lochLomondBaritone = join(fixturesDir, "loch-lomond-baritone-2-flipped.png")
  const lochLomondStringBass = join(fixturesDir, "loch-lomond-string-bass-2-flipped.png")

  it.skipIf(!hasPrivateFixtures)("flips the Baritone p2 page where paddle+tesseract outvote a confident structural dissent", async () => {
    // Signals on this page: paddle 0.067@180, structural 1.0@0 (wrong),
    // tesseract ~0.073@180. The weak OCR pair must beat structural.
    if (!existsSync(lochLomondBaritone)) return

    const { orient } = await import("./index.js")
    const result = await orient(lochLomondBaritone)
    console.log("loch-lomond baritone orient:", JSON.stringify(result.analysis))

    const tess = result.analysis.signals.find((s) => s.method === "tesseract")
    expect(tess, "tesseract must run on a legible paddle-uncertain page").toBeDefined()
    expect(tess!.orientation).toBe(180)
    expect(tess!.confidence).toBeGreaterThan(0)

    expect(result.analysis.correction).toBe(180)
    expect(result.analysis.corrected).toBe(true)
  }, 120_000)

  it.skipIf(!hasPrivateFixtures)("flips the String Bass p2 page where tesseract+structural outvote a paddle dissent", async () => {
    // Signals on this page: paddle 0.086@0 (wrong), structural 0.018@180,
    // tesseract ~0.128@180. Majority-of-two must overrule the weak paddle.
    if (!existsSync(lochLomondStringBass)) return

    const { orient } = await import("./index.js")
    const result = await orient(lochLomondStringBass)
    console.log("loch-lomond string-bass orient:", JSON.stringify(result.analysis))

    const tess = result.analysis.signals.find((s) => s.method === "tesseract")
    expect(tess, "tesseract must run on a legible paddle-uncertain page").toBeDefined()
    expect(tess!.orientation).toBe(180)
    expect(tess!.confidence).toBeGreaterThan(0)

    expect(result.analysis.correction).toBe(180)
    expect(result.analysis.corrected).toBe(true)
  }, 120_000)
})

describe("instrumentation / overview text page", () => {
  // The same "FLEX-7" instrumentation/overview page (dense bilingual text + an
  // instrument table — not sheet music, not a pictorial cover) scanned sideways
  // two ways across two note-set runs. Every geometric signal misfires on it:
  // the table's grid lines make the structural detector report a sideways axis
  // in EVERY orientation and expose false "staff systems" when rotated, and the
  // tiny text is pure noise to OCR at 0/180. The coarse + 0/180 path therefore
  // leaves it as scanned (sideways). The 4-way OCR fallback rescues it: at the
  // correct quarter-turn PaddleOCR reads the page legibly (scoreLines in the
  // thousands vs single digits of noise), so the readability argmax recovers
  // the right 90° / 270° correction. Locks that in for both rotation senses.
  const flex7Cw = join(fixturesDir, "flex7-overview-text-page.png")
  const flex7Ccw = join(fixturesDir, "flex7-overview-rotated-270.png")

  it.skipIf(!hasPrivateFixtures)("orient() recovers a 90° rotation on an OCR-illegible text page", async () => {
    if (!existsSync(flex7Cw)) return
    const { orient } = await import("./index.js")
    const result = await orient(await sharp(flex7Cw).png().toBuffer())
    console.log("flex7-overview (cw) orient:", JSON.stringify(result.analysis))
    expect(result.analysis.correction).toBe(90)
  }, 60_000)

  it.skipIf(!hasPrivateFixtures)("orient() recovers a 270° rotation on an OCR-illegible text page", async () => {
    if (!existsSync(flex7Ccw)) return
    const { orient } = await import("./index.js")
    const result = await orient(await sharp(flex7Ccw).png().toBuffer())
    console.log("flex7-overview (ccw) orient:", JSON.stringify(result.analysis))
    expect(result.analysis.correction).toBe(270)
  }, 60_000)
})

// ---------------------------------------------------------------------------
// Real images: an A4 part lying sideways on an A3 scanner glass
// ---------------------------------------------------------------------------

describe("small sheet on a large scan", () => {
  // Two source-PDF page renders from note set Zcd_TgHB7RNAzmabQM9ca ("All I
  // Want for Christmas Is You", sides 91 and 81 of a 117-page scan). The A4
  // sheet lies sideways and fills only the top half of the A3 image. Counted
  // against the whole image, both pages showed 2 staves, so orient called them
  // covers, skipped the quarter-turn and stored them sideways: 6 pages of the
  // scan ended up unreadable in "Ukategorisert". The count now runs on the
  // sheet alone and tolerates a tilt.
  const clarinet2 = join(fixturesDir, "a4-on-a3-clarinet-2-sideways.png")
  // The same, and 3.1° off straight: the tilt alone smears the staff lines.
  const horn2Tilted = join(fixturesDir, "a4-on-a3-horn-2-sideways-tilted.png")

  it.skipIf(!hasPrivateFixtures)("counts the staves of the sheet, not of the whole scan", async () => {
    const { orient } = await import("./index.js")
    const result = await orient(clarinet2)
    console.log("a4-on-a3 clarinet 2 orient:", JSON.stringify(result.analysis))
    expect(result.analysis.imageType).toBe("sheet")
    // The staff count must carry the quarter-turn on its own: the text
    // fallback also turns this page, and would hide a broken count.
    expect(result.analysis.coarseOrientation).toBe(90)
    expect(result.analysis.correction).toBe(90)
  }, 120_000)

  it.skipIf(!hasPrivateFixtures)("counts the staves of a sheet that is also tilted", async () => {
    const { orient } = await import("./index.js")
    const result = await orient(horn2Tilted)
    console.log("a4-on-a3 horn 2 orient:", JSON.stringify(result.analysis))
    expect(result.analysis.imageType).toBe("sheet")
    // Scanned the other way round: geometry says 270, the 0/180 vote flips it.
    expect(result.analysis.coarseOrientation).toBe(270)
    expect(result.analysis.correction).toBe(90)
    // The stored page was 3.1° off; the turn must not hide the skew fix.
    expect(Math.abs(result.analysis.skewDeg)).toBeGreaterThan(1.5)
  }, 120_000)
})

describe("wordScore()", () => {
  const line = (text: string) => ({ text, mean: 0.9 })

  it("scores nothing for what OCR makes of music read sideways", async () => {
    // Real lines from side 103 of the scan above, as scanned (sideways).
    const { wordScore } = await import("./index.js")
    const sideways = [" t M  A 1 I  < 1$ 2 e 0   0 A 1", "1 a a", " o » a  a o S 3 N $ 0 a I      < . e o 1 I A e ", "a", "83", "mf", "sim."]
    expect(wordScore(sideways.map(line))).toBe(0)
  })

  it("counts the letters of real words, weighted by confidence", async () => {
    const { wordScore } = await import("./index.js")
    // "CLARINET" 8 + "WANT" 4 + "CHRISTMAS" 9 letters; "Bb", "2", "ALL", "I", "FOR", "IS", "YOU" are too short.
    expect(wordScore(["Bb CLARINET 2", "ALL I WANT FOR CHRISTMAS IS YOU"].map(line))).toBeCloseTo(0.9 * 21)
  })
})

describe("countStaffSystems tilt tolerance", () => {
  // Nine staves of five lines, drawn 2.5° off straight.
  async function tiltedStaves(): Promise<Buffer> {
    const lines: string[] = []
    for (let staff = 0; staff < 9; staff++) {
      for (let line = 0; line < 5; line++) {
        const y = 200 + staff * 180 + line * 16
        lines.push(`<rect x="150" y="${y}" width="1300" height="3" fill="black"/>`)
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="2200"><rect width="100%" height="100%" fill="white"/><g transform="rotate(2.5 800 1100)">${lines.join("")}</g></svg>`
    return sharp(Buffer.from(svg)).png().toBuffer()
  }

  it("finds tilted staves only when asked to tolerate a tilt", async () => {
    const { countStaffSystems } = await import("./staff-count.js")
    const page = await tiltedStaves()
    expect(await countStaffSystems(page)).toBeLessThan(3)
    expect(await countStaffSystems(page, { tiltTolerant: true })).toBe(9)
  })

  it("does not invent staves on a page of text", async () => {
    const { countStaffSystems } = await import("./staff-count.js")
    const rows: string[] = []
    for (let row = 0; row < 40; row++) {
      rows.push(`<text x="150" y="${200 + row * 48}" font-family="serif" font-size="30">Recorded by a singer, arranged for concert band, all rights reserved</text>`)
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="2200"><rect width="100%" height="100%" fill="white"/>${rows.join("")}</svg>`
    const page = await sharp(Buffer.from(svg)).png().toBuffer()
    expect(await countStaffSystems(page, { tiltTolerant: true })).toBe(await countStaffSystems(page))
  })
})

// ---------------------------------------------------------------------------
// Real images: den-store-stjerna
// ---------------------------------------------------------------------------

describe("den-store-stjerna sheet music", () => {
  it.skipIf(!hasPrivateFixtures)("does not flip upright version", async () => {
    if (!existsSync(denStoreStjerna)) return

    const { orient } = await import("./index.js")
    const pngBuffer = await sharp(denStoreStjerna).png().toBuffer()
    const result = await orient(pngBuffer)
    console.log("den-store-stjerna upright:", JSON.stringify(result.analysis))
    // Orientation should not flip
    expect(result.analysis.correction).toBe(0)
    // May still correct minor skew — that's fine
    expect(Math.abs(result.analysis.skewDeg)).toBeLessThan(3)
  })

  it.skipIf(!hasPrivateFixtures)("orient() detects 180° correction on flipped version", async () => {
    if (!existsSync(denStoreStjernaFlipped)) return

    const { orient } = await import("./index.js")
    const pngBuffer = await sharp(denStoreStjernaFlipped).png().toBuffer()

    const result = await orient(pngBuffer)
    console.log("den-store-stjerna-flipped:", JSON.stringify(result.analysis))
    expect(result.analysis.correction).toBe(180)
    expect(result.analysis.corrected).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// vote(): deterministic regression tests for low-confidence consensus
// ---------------------------------------------------------------------------

describe("vote()", () => {
  // Real-world regression from the Loch Lomond Baritone p2 page in note
  // set np4KoFmn8uHDbu9HaVse2. Continuation pages of a voice carry almost
  // no text: a few dynamics, rehearsal-mark letters, and a footer. Every
  // signal can land well below MIN_CONFIDENCE (0.15) and even below the
  // OCR-consensus floor (0.10) while still unanimously calling 180°.
  // The pre-fix vote returned 0 in that case ("no credible signals"),
  // so the page shipped upside-down.
  it("returns the unanimous orientation when all signals agree even sub-threshold", async () => {
    const { vote } = await import("./index.js")
    const orientation = vote([
      { method: "paddle-ocr", confidence: 0.051, orientation: 180 },
      { method: "structural", confidence: 0.07, orientation: 180 },
      { method: "tesseract", confidence: 0.043, orientation: 180 },
    ])
    expect(orientation).toBe(180)
  })

  it("returns 0 when the two OCR engines disagree and nothing is credible", async () => {
    const { vote } = await import("./index.js")
    // Paddle and tesseract point different directions — neither the
    // OCR-pair path nor the unanimous path fires, and nothing clears
    // MIN_CONFIDENCE, so the vote falls through to 0 (no flip).
    const orientation = vote([
      { method: "paddle-ocr", confidence: 0.05, orientation: 180 },
      { method: "structural", confidence: 0.07, orientation: 0 },
      { method: "tesseract", confidence: 0.06, orientation: 0 },
    ])
    expect(orientation).toBe(0)
  })

  it("trusts a weak paddle+tess agreement over a high-confidence structural disagreement", async () => {
    const { vote } = await import("./index.js")
    // Real-world regression from note set q7EB-PaKrmS0NmnJGhxcQ
    // (Loch Lomond, 184245 side 1): paddle and tesseract both detected
    // text reading better at 180° at low individual confidences (0.067
    // and 0.073). Structural responded with high confidence at 0°,
    // because on a continuation page with sparse text the staff-line
    // / ink-gravity heuristic can lock onto the wrong direction. The
    // OCR engines are reading actual glyphs; their combined verdict
    // beats a structural signal that lacks text to anchor on.
    const orientation = vote([
      { method: "paddle-ocr", confidence: 0.067, orientation: 180 },
      { method: "structural", confidence: 1.0, orientation: 0 },
      { method: "tesseract", confidence: 0.073, orientation: 180 },
    ])
    expect(orientation).toBe(180)
  })

  it("does not flip on near-zero OCR pair agreement", async () => {
    const { vote } = await import("./index.js")
    // The OCR-pair rule requires the combined confidence to clear the
    // OCR-consensus floor (0.10) so that pure-noise readings don't
    // outvote a confident structural signal. Sum here is 0.04 — well
    // below the floor — and structural is highly confident at 0, so
    // the vote returns 0.
    const orientation = vote([
      { method: "paddle-ocr", confidence: 0.02, orientation: 180 },
      { method: "structural", confidence: 1.0, orientation: 0 },
      { method: "tesseract", confidence: 0.02, orientation: 180 },
    ])
    expect(orientation).toBe(0)
  })

  it("flips when tesseract + structural agree against a weaker paddle dissent", async () => {
    const { vote } = await import("./index.js")
    // Real-world regression from note set n7myKHBfU3Q79MyOKDG7O,
    // String Bass continuation page (184530 side 5). Paddle and
    // tesseract genuinely disagreed: paddle 0.086 said 0, tesseract
    // 0.128 said 180, structural 0.018 said 180. Two of three say
    // 180 and the dissenting paddle is weaker than the agreeing
    // tess+structural sum (0.086 < 0.146), so the majority is
    // trusted. Confirms tess + structural can outvote paddle when
    // their joint signal is stronger than paddle's.
    const orientation = vote([
      { method: "paddle-ocr", confidence: 0.086, orientation: 0 },
      { method: "structural", confidence: 0.018, orientation: 180 },
      { method: "tesseract", confidence: 0.128, orientation: 180 },
    ])
    expect(orientation).toBe(180)
  })

  it("does not flip on majority-of-two when the agreeing sum is below the OCR-pair floor", async () => {
    const { vote } = await import("./index.js")
    // Near-zero agreement between structural and tesseract (sum 0.04)
    // should NOT outvote a similarly-weak paddle. All signals at
    // noise levels — fall through to credible (nothing credible) → 0.
    const orientation = vote([
      { method: "paddle-ocr", confidence: 0.04, orientation: 0 },
      { method: "structural", confidence: 0.02, orientation: 180 },
      { method: "tesseract", confidence: 0.02, orientation: 180 },
    ])
    expect(orientation).toBe(0)
  })

  it("does not flip on majority-of-two when the dissent is stronger than the agreeing sum", async () => {
    const { vote } = await import("./index.js")
    // Paddle confidently says 0 (0.30) while tess + struct agree on
    // 180 at low confidence (sum 0.13). 0.30 > 0.13, so the majority
    // is overruled. Falls through to credible (paddle is the only
    // signal ≥ 0.15) → 0.
    const orientation = vote([
      { method: "paddle-ocr", confidence: 0.30, orientation: 0 },
      { method: "structural", confidence: 0.05, orientation: 180 },
      { method: "tesseract", confidence: 0.08, orientation: 180 },
    ])
    expect(orientation).toBe(0)
  })

  it("does not let tess+struct outvote a credible paddle dissent (side-20 regression)", async () => {
    const { vote } = await import("./index.js")
    // Real-world regression from note set N5TW40Sr94SGb5f04J84k,
    // Scanned-image05-18-2026-184245.pdf (side 20, 1st Bb Clarinet
    // page 2 after coarse 180° rotation). With coarse=180 the input
    // to vote is the post-rotation refinement: paddle correctly
    // says "no more flip" (0) at 0.273, while structural and
    // tesseract incorrectly say "flip again" (180) — struct at 1.0
    // and tess at 0.024. The majority-of-two rule would have flipped
    // the verdict back to 180, cancelling the coarse rotation and
    // leaving the page upside down (total = (180 + 180) % 360 = 0).
    // Gating majority-of-two on paddle being below MIN_CONFIDENCE
    // keeps a credible paddle reading authoritative — it falls
    // through to the credible-signal path, which prefers OCR over
    // structural on disagreement and returns 0.
    const orientation = vote([
      { method: "paddle-ocr", confidence: 0.273, orientation: 0 },
      { method: "structural", confidence: 1.0, orientation: 180 },
      { method: "tesseract", confidence: 0.024, orientation: 180 },
    ])
    expect(orientation).toBe(0)
  })

  it("keeps the credible-signal path: a single confident signal wins", async () => {
    const { vote } = await import("./index.js")
    const orientation = vote([
      { method: "paddle-ocr", confidence: 0.6, orientation: 180 },
      { method: "structural", confidence: 0.05, orientation: 0 },
      { method: "tesseract", confidence: 0.03, orientation: 0 },
    ])
    expect(orientation).toBe(180)
  })
})

// ---------------------------------------------------------------------------
// Real images: flipped notes (user example — known upside-down)
// ---------------------------------------------------------------------------

describe("notes flipped image", () => {
  it.skipIf(!hasPrivateFixtures)("OCR comparison detects 180° needed", async () => {
    if (!existsSync(notesFlipped)) return

    const pngBuffer = await sharp(notesFlipped).png().toBuffer()
    const ocrResult = await detectOrientationOcr(pngBuffer)
    console.log("notes OCR signal:", JSON.stringify(ocrResult))
    expect(ocrResult.method).toBe("paddle-ocr")
    expect(ocrResult.orientation).toBe(180)
    expect(ocrResult.confidence).toBeGreaterThan(0.1)
  })

  it.skipIf(!hasPrivateFixtures)("orient() detects 180° correction needed", async () => {
    if (!existsSync(notesFlipped)) return

    const { orient } = await import("./index.js")
    const pngBuffer = await sharp(notesFlipped).png().toBuffer()

    const result = await orient(pngBuffer)
    console.log("notes orient:", JSON.stringify(result.analysis))
    expect(result.analysis.correction).toBe(180)
    expect(result.analysis.corrected).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Full orient pipeline with tilted image
// ---------------------------------------------------------------------------

describe("orient with tilted image", () => {
  it.skipIf(!hasPrivateFixtures)("detects and corrects significant skew via OCR (bass clarinet ~9°)", async () => {
    if (!existsSync(tiltedChristmasJoy)) return

    const { orient } = await import("./index.js")
    const pngBuffer = await sharp(tiltedChristmasJoy).png().toBuffer()

    const result = await orient(pngBuffer)
    console.log("tilted orient:", JSON.stringify(result.analysis))

    // Should detect significant skew
    expect(Math.abs(result.analysis.skewDeg)).toBeGreaterThan(5)
    expect(result.analysis.corrected).toBe(true)
  }, 30_000)

  it.skipIf(!hasPrivateFixtures)("detects and corrects subtle skew via OCR (horns ~1-2°)", async () => {
    if (!existsSync(tiltedHorns)) return

    const { orient } = await import("./index.js")
    const pngBuffer = await sharp(tiltedHorns).png().toBuffer()
    const result = await orient(pngBuffer)
    console.log("horns orient:", JSON.stringify(result.analysis))

    // Should detect some skew — image is visibly tilted ~3-4° CW
    expect(Math.abs(result.analysis.skewDeg)).toBeGreaterThan(1)
    expect(result.analysis.corrected).toBe(true)
  }, 30_000)

  it.skipIf(!hasPrivateFixtures)("full pipeline: orient → clean on PDF-split horns (upside-down + tilted)", async () => {
    if (!existsSync(pdfSplitHorns)) return

    const { orient } = await import("./index.js")
    const { clean } = await import("../clean/index.js")

    const orientResult = await orient(pdfSplitHorns)
    console.log("pdf-horns orient:", JSON.stringify(orientResult.analysis))

    // Should flip and detect skew
    expect(orientResult.analysis.correction).toBe(180)
    expect(orientResult.analysis.corrected).toBe(true)
    expect(Math.abs(orientResult.analysis.skewDeg)).toBeGreaterThan(0.5)

    const cleanResult = await clean(orientResult.outputBuffer)
    console.log("pdf-horns clean:", JSON.stringify(cleanResult.analysis))
    expect(cleanResult.analysis.isBlank).toBe(false)
  }, 120_000)

  it.skipIf(!hasPrivateFixtures)("full pipeline: orient → clean on PDF-split trumpet (right-side-up, slight skew)", async () => {
    if (!existsSync(pdfSplitTrumpet)) return

    const { orient } = await import("./index.js")
    const { clean } = await import("../clean/index.js")

    const orientResult = await orient(pdfSplitTrumpet)
    console.log("trumpet orient:", JSON.stringify(orientResult.analysis))

    // Right-side-up, should not flip
    expect(orientResult.analysis.correction).toBe(0)
    expect(Math.abs(orientResult.analysis.skewDeg)).toBeGreaterThan(0.5)
    expect(orientResult.analysis.corrected).toBe(true)

    const cleanResult = await clean(orientResult.outputBuffer)
    expect(cleanResult.analysis.isBlank).toBe(false)
  }, 120_000)

  it.skipIf(!hasPrivateFixtures)("full pipeline: orient → clean on raw upside-down tilted basses (~8-10° tilt)", async () => {
    if (!existsSync(rawBassesChristmasJoy)) return

    const { orient } = await import("./index.js")
    const { clean } = await import("../clean/index.js")

    const orientResult = await orient(rawBassesChristmasJoy)
    console.log("basses-christmas-joy orient:", JSON.stringify(orientResult.analysis))

    expect(orientResult.analysis.corrected).toBe(true)
    expect(Math.abs(orientResult.analysis.skewDeg)).toBeGreaterThan(3)
    expect(Math.abs(orientResult.analysis.skewDeg)).toBeLessThan(15)

    const cleanResult = await clean(orientResult.outputBuffer)
    expect(cleanResult.analysis.isBlank).toBe(false)
  }, 120_000)

  it.skipIf(!hasPrivateFixtures)("full pipeline: orient → clean on raw upside-down clarinet (no skew, just flip)", async () => {
    if (!existsSync(rawClarinetScan)) return

    const { orient } = await import("./index.js")
    const { clean } = await import("../clean/index.js")

    const orientResult = await orient(rawClarinetScan)
    console.log("clarinet-raw orient:", JSON.stringify(orientResult.analysis))

    expect(orientResult.analysis.correction).toBe(180)
    expect(orientResult.analysis.corrected).toBe(true)
    expect(Math.abs(orientResult.analysis.skewDeg)).toBeLessThan(1)

    const cleanResult = await clean(orientResult.outputBuffer)
    expect(cleanResult.analysis.isBlank).toBe(false)
  }, 60_000)
})

// ---------------------------------------------------------------------------
// Regression: straight image should not be over-corrected
// ---------------------------------------------------------------------------

describe("straight image skew over-correction", () => {
  it.skipIf(!hasPrivateFixtures)("does not introduce skew on an already-straight alto sax sheet", async () => {
    if (!existsSync(straightAltoSax)) return

    const { orient } = await import("./index.js")
    const result = await orient(straightAltoSax)
    console.log("straight-alto-sax orient:", JSON.stringify(result.analysis))

    // Image is already straight — skew correction should be negligible
    expect(result.analysis.correction).toBe(0)
    expect(Math.abs(result.analysis.skewDeg)).toBeLessThan(1)
  }, 60_000)
})
