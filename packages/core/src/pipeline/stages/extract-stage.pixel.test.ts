import { describe, it, expect } from "vitest"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { executeExtractStage, detectMusicRegions, truncateAtMusicAnnotations, isMusicNoiseLine, filterMusicNoiseLines, mergeRawLines } from "./extract-stage.js"
import type { OcrLine } from "./extract-stage.js"
import { hasFixtures, privateFixtures } from "../../../../../test-support/private-fixtures.js"

const FIXTURES_DIR = privateFixtures(path.resolve(import.meta.dirname, "../../ocr/fixtures"))
const christmasJoy = path.join(FIXTURES_DIR, "christmas-joy.png")
const titleBlockAboveStaff = path.join(FIXTURES_DIR, "title-block-above-staff.png")
const lochLomondOverview = path.join(FIXTURES_DIR, "loch-lomond-overview.png")
const festtogPhotosCover = path.join(
  privateFixtures(path.resolve(import.meta.dirname, "../../clean/fixtures")),
  "cover-festtog-photos.png",
)

describe("music region detection", () => {
  it.skipIf(!hasFixtures(christmasJoy))("detects music block on christmas-joy fixture", async () => {
    const buf = await readFile(christmasJoy)
    const regions = await detectMusicRegions(buf)

    // Should find at least one contiguous music block
    expect(regions.length).toBeGreaterThanOrEqual(1)

    // The block should cover the middle of the page (roughly 13%-99%)
    // Bottom padding is generous (60px) to catch stray notes below staves
    const mainRegion = regions[0]
    expect(mainRegion.topFrac).toBeGreaterThan(0.10)
    expect(mainRegion.topFrac).toBeLessThan(0.20)
    expect(mainRegion.bottomFrac).toBeGreaterThan(0.85)
    expect(mainRegion.bottomFrac).toBeLessThan(1.0)
  })

  it.skipIf(!hasFixtures(titleBlockAboveStaff))("keeps a title block above the first staff out of the music", async () => {
    // "When Christmas Comes to Town", Clarinet 1 (printer scan, 2026-11-16).
    // The header (part label at 4%, title, subtitle, credits down to 11%)
    // splits into thin ink bands like a staff, and was read as music: the
    // title survived only in rawLines. The first staff starts at about 13%.
    const buf = await readFile(titleBlockAboveStaff)
    const regions = await detectMusicRegions(buf)

    expect(regions.length).toBeGreaterThanOrEqual(1)
    for (const r of regions) expect(r.topFrac).toBeGreaterThan(0.11)
    expect(regions[0].topFrac).toBeLessThan(0.14)
  })

  it("returns empty regions for a blank image", async () => {
    const sharp = (await import("sharp")).default
    const buf = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 255, g: 255, b: 255 } },
    }).png().toBuffer()

    const regions = await detectMusicRegions(buf)
    expect(regions).toEqual([])
  })
})

describe("executeExtractStage with photo masking on cover", () => {
  it.skipIf(!hasFixtures(festtogPhotosCover))("extracts the title without photo-collage distractions", { timeout: 30_000 }, async () => {
    const buf = await readFile(festtogPhotosCover)

    const result = await executeExtractStage({ cleanedBuffer: buf, imageType: "cover" })

    // Photo masking should have fired with several regions
    expect(result.photoRegionsMasked).toBeGreaterThanOrEqual(5)

    // Title (split across two lines on this cover) must be present in the OCR
    expect(result.ocrText).toMatch(/DET\s*G[ÅA]R\s*ET\s*FESTTOG/i)
    expect(result.ocrText).toMatch(/GJENNOM\s*LANDET/i)

    // Credits must be readable too — these sit between title and music
    // notation on a normal sheet, but on a cover they're just below the title
    expect(result.ocrText).toMatch(/Carl-Andreas\s*N[æa]ss/i)
    expect(result.ocrText).toMatch(/Grethe\s*Myhre\s*Skottene/i)

    // Music region detection is suppressed on cover pages — covers carry no
    // staves but their photo bands fool the projection-profile detector.
    expect(result.musicRegions).toEqual([])

    // The Vision-OCR upgrade only fires when a vision model on our own
    // machines is installed (none is); without it, Paddle's reading stands
    // and special characters (`å`) get dropped. The strict assertion only
    // runs when Vision was actually invoked.
    if (result.symbolSource === "vision") {
      expect(result.ocrText).toMatch(/DET\s+GÅR\s+ET\s+FESTTOG/i)
    }
  })
})

describe("executeExtractStage on a dense multi-column overview", () => {
  // The Loch Lomond back-cover instrumentation page lays its part list out
  // in three publisher columns. Earlier OCR runs lost the "1-1st Eb Alto
  // Saxophone" line entirely — the column-2 row-1 entry — while the
  // adjacent column-3 row-1 entry ("2-1st Trombone") was OCR'd twice.
  // The visible result downstream: the overview registered alto sax v2
  // but not v1, and the v1 scan came through as an "ikke i oversikt"
  // scan-only voice in the UI.
  //
  // Lock in that every column line of the instrumentation is captured so
  // future OCR / multi-pass merge tweaks can't regress the dense-overview
  // case again.
  it.skipIf(!hasFixtures(lochLomondOverview))("captures every instrument line from the Loch Lomond overview page", { timeout: 60_000 }, async () => {
    const buf = await readFile(lochLomondOverview)

    const result = await executeExtractStage({ cleanedBuffer: buf, imageType: "sheet" })

    const haystack = [
      result.ocrText,
      ...result.rawLines.map((l) => l.text),
    ].join("\n")

    // Column 1 — woodwinds top, low woodwinds bottom
    expect(haystack).toMatch(/1\s*Full Score/i)
    expect(haystack).toMatch(/1\s*C\s*Piccolo/i)
    expect(haystack).toMatch(/3-1st\s*Flute/i)
    expect(haystack).toMatch(/3-2nd\s*Flute/i)
    expect(haystack).toMatch(/1-1st\s*Oboe/i)
    expect(haystack).toMatch(/1-2nd\s*Oboe/i)
    expect(haystack).toMatch(/1-1st\s*Bassoon/i)
    expect(haystack).toMatch(/1-2nd\s*Bassoon/i)
    expect(haystack).toMatch(/1\s*Eb\s*Clarinet/i)
    expect(haystack).toMatch(/4-1st\s*Bb\s*Clarinet/i)
    expect(haystack).toMatch(/4-2nd\s*Bb\s*Clarinet/i)
    expect(haystack).toMatch(/4-3rd\s*Bb\s*Clarinet/i)
    expect(haystack).toMatch(/2\s*Eb\s*Alto Clarinet/i)
    expect(haystack).toMatch(/2\s*Bb\s*Bass Clarinet/i)

    // Column 2 — saxophones, cornets, horns. The 1st alto sax line is the
    // one earlier runs lost; assert it explicitly so the regression is
    // unmissable in test output.
    expect(haystack).toMatch(/1-1st\s*Eb\s*Alto Saxophone/i)
    expect(haystack).toMatch(/1-2nd\s*Eb\s*Alto Saxophone/i)
    expect(haystack).toMatch(/1\s*Bb\s*Tenor Saxophone/i)
    expect(haystack).toMatch(/1\s*Eb\s*Baritone Saxophone/i)
    expect(haystack).toMatch(/3-1st\s*Bb\s*Cornet/i)
    expect(haystack).toMatch(/3-2nd\s*Bb\s*Cornet/i)
    expect(haystack).toMatch(/3-3rd\s*Bb\s*Cornet/i)
    expect(haystack).toMatch(/2-1st\s*&\s*2nd\s*Horns?\s*in\s*F/i)
    expect(haystack).toMatch(/2-3rd\s*&\s*4th\s*Horns?\s*in\s*F/i)

    // Column 3 — low brass, basses, percussion
    expect(haystack).toMatch(/2-1st\s*Trombone/i)
    expect(haystack).toMatch(/2-2nd\s*Trombone/i)
    expect(haystack).toMatch(/2-3rd\s*Trombone/i)
    expect(haystack).toMatch(/2\s*Baritone\s*\(Bass\s*Clef\)/i)
    expect(haystack).toMatch(/2\s*Baritone\s*\(Treble\s*Clef\)/i)
    expect(haystack).toMatch(/5\s*Basses/i)
    expect(haystack).toMatch(/1\s*String Bass/i)
    expect(haystack).toMatch(/3\s*Percussion\s*I\b/i)
    expect(haystack).toMatch(/3\s*Percussion\s*II\b/i)
  })
})

describe("executeExtractStage with music region filtering", () => {
  it.skipIf(!hasFixtures(christmasJoy))("preserves header text and drops bottom half on christmas-joy fixture", { timeout: 30_000 }, async () => {
    const buf = await readFile(christmasJoy)

    const result = await executeExtractStage({ cleanedBuffer: buf })

    // Music regions should be detected
    expect(result.musicRegions.length).toBeGreaterThanOrEqual(1)

    // Header text (top half) must survive filtering
    expect(result.ocrText).toMatch(/Christmas Joy/i)
    expect(result.ocrText).toMatch(/Horns in F/i)
    expect(result.ocrText).toMatch(/Sammy Nestico/i)

    // Bottom half is dropped when music regions are present —
    // footer text like copyright should NOT appear
    expect(result.ocrText).not.toMatch(/ALL RIGHTS RESERVED/i)

    // Music noise from the middle of the page must be filtered
    expect(result.ocrText).not.toMatch(/Allargando/i)
    expect(result.ocrText).not.toMatch(/Religioso/i)
    expect(result.ocrText).not.toMatch(/DECK THE HALLS/i)
    expect(result.ocrText).not.toMatch(/Tempo di marcia/i)
    expect(result.ocrText).not.toMatch(/WASSAIL SONG/i)

    // No vision model read this page
    expect(result.symbolSource).not.toBe("vision")
  })
})

const DEDUPE_FIXTURES_DIR = privateFixtures(path.resolve(import.meta.dirname, "fixtures"))
const fluteScan1 = path.join(DEDUPE_FIXTURES_DIR, "flute-scan-1.png")
const fluteScan2 = path.join(DEDUPE_FIXTURES_DIR, "flute-scan-2.png")

describe("consistent OCR across scans of the same page", () => {
  it.skipIf(!hasFixtures(fluteScan1, fluteScan2))("produces the same header lines for two flute scans", { timeout: 60_000 }, async () => {
    const buf1 = await readFile(fluteScan1)
    const buf2 = await readFile(fluteScan2)

    const [result1, result2] = await Promise.all([
      executeExtractStage({ cleanedBuffer: buf1 }),
      executeExtractStage({ cleanedBuffer: buf2 }),
    ])

    // Both must contain the same header content
    for (const result of [result1, result2]) {
      expect(result.ocrText).toMatch(/Flute/i)
      expect(result.ocrText).toMatch(/Den store stjerna/i)
      expect(result.ocrText).toMatch(/Svein Gundersen/i)
      expect(result.ocrText).toMatch(/Torskangerpoll/i)
    }

    // OCR text should be identical across both scans
    expect(result1.ocrText).toBe(result2.ocrText)
  })
})

function makeLine(text: string, centerY = 0, height = 12): OcrLine {
  return { text, height, centerY }
}

describe("isMusicNoiseLine", () => {
  it("flags dynamic markings", () => {
    for (const dyn of ["f", "ff", "mf", "mp", "p", "pp", "sfz"]) {
      expect(isMusicNoiseLine(dyn)).toBe(true)
    }
  })

  it("flags bare rehearsal numbers", () => {
    for (const num of ["10", "35", "92", "0"]) {
      expect(isMusicNoiseLine(num)).toBe(true)
    }
  })

  it("flags direction terms", () => {
    for (const term of ["rit.", "cresc.", "molto rit.", "dim."]) {
      expect(isMusicNoiseLine(term)).toBe(true)
    }
  })

  it("flags single consonant characters (stray note names)", () => {
    expect(isMusicNoiseLine("n")).toBe(true)
    expect(isMusicNoiseLine("c")).toBe(true)
    expect(isMusicNoiseLine("3")).toBe(true)
  })

  it("preserves real text", () => {
    expect(isMusicNoiseLine("Clarinet in Bb 3")).toBe(false)
    expect(isMusicNoiseLine("Den store stjerna")).toBe(false)
    expect(isMusicNoiseLine("Arr: Idar Torskangerpoll")).toBe(false)
    expect(isMusicNoiseLine("Copyright")).toBe(false)
    expect(isMusicNoiseLine("ISMN 979-0-2617-0363-5")).toBe(false)
    expect(isMusicNoiseLine("Noteservice")).toBe(false)
    expect(isMusicNoiseLine("Bb")).toBe(false)
  })
})

describe("filterMusicNoiseLines", () => {
  it("removes noise lines while keeping text", () => {
    const lines = [
      makeLine("Clarinet in Bb 3"),
      makeLine("Den store stjerna"),
      makeLine("mp"),
      makeLine("10"),
      makeLine("Arr: Idar Torskangerpoll"),
      makeLine("f"),
    ]
    const result = filterMusicNoiseLines(lines)
    expect(result.map((l) => l.text)).toEqual([
      "Clarinet in Bb 3",
      "Den store stjerna",
      "Arr: Idar Torskangerpoll",
    ])
  })
})

describe("truncateAtMusicAnnotations", () => {
  it("truncates at Moderato after metadata lines", () => {
    const lines = [
      makeLine("Trumpet in Bb", 50),
      makeLine("Song Title", 100),
      makeLine("Moderato", 200),
      makeLine("some music text", 300),
    ]
    const result = truncateAtMusicAnnotations(lines)
    expect(result).toHaveLength(2)
    expect(result.map((l) => l.text)).toEqual(["Trumpet in Bb", "Song Title"])
  })

  it("does not truncate when annotation is the first line", () => {
    const lines = [
      makeLine("Allegro", 50),
      makeLine("Trumpet in Bb", 100),
    ]
    const result = truncateAtMusicAnnotations(lines)
    expect(result).toHaveLength(2)
  })

  it("handles compound terms like Tempo di marcia", () => {
    const lines = [
      makeLine("Horns in F", 50),
      makeLine("Tempo di marcia", 200),
    ]
    const result = truncateAtMusicAnnotations(lines)
    expect(result).toHaveLength(1)
    expect(result[0].text).toBe("Horns in F")
  })

  it("does not truncate on 'piano' (instrument name, not in list)", () => {
    const lines = [
      makeLine("Song Title", 50),
      makeLine("Piano", 100),
    ]
    const result = truncateAtMusicAnnotations(lines)
    expect(result).toHaveLength(2)
  })

  it("returns unchanged when no annotations found", () => {
    const lines = [
      makeLine("Trumpet in Bb", 50),
      makeLine("Song Title", 100),
      makeLine("Arr. Someone", 150),
    ]
    const result = truncateAtMusicAnnotations(lines)
    expect(result).toHaveLength(3)
  })

  it("handles empty input", () => {
    expect(truncateAtMusicAnnotations([])).toEqual([])
  })

  it("handles single-line input", () => {
    const lines = [makeLine("Moderato", 50)]
    expect(truncateAtMusicAnnotations(lines)).toHaveLength(1)
  })

  it("matches case-insensitively", () => {
    const lines = [
      makeLine("Trumpet in Bb", 50),
      makeLine("ALLEGRO CON BRIO", 100),
    ]
    const result = truncateAtMusicAnnotations(lines)
    expect(result).toHaveLength(1)
  })

  it("matches annotation embedded in a longer line", () => {
    const lines = [
      makeLine("Song Title", 50),
      makeLine("Moderato q=120", 100),
    ]
    const result = truncateAtMusicAnnotations(lines)
    expect(result).toHaveLength(1)
  })
})

describe("mergeRawLines", () => {
  const mk = (text: string, centerY: number, height = 50): OcrLine => ({ text, centerY, height })

  it("merges same-line readings across passes", () => {
    const original = [mk("1st Bb Clarinet", 100)]
    const secondary = [mk("1st Bb Clarinet", 102)]
    const merged = mergeRawLines(original, secondary)
    expect(merged).toHaveLength(1)
    expect(merged[0].text).toBe("1st Bb Clarinet")
  })

  it("keeps both lines when texts disagree despite same Y (multi-column)", () => {
    const original = [mk("3-3rd Bb Cornet", 3800)]
    const secondary = [mk("5 Basses", 3800)]
    const merged = mergeRawLines(original, secondary)
    expect(merged).toHaveLength(2)
    const texts = merged.map((l) => l.text).sort()
    expect(texts).toEqual(["3-3rd Bb Cornet", "5 Basses"])
  })

  it("does not collapse same-Y different-column rows on a dense overview", () => {
    const original = [
      mk("3-3rd Bb Cornet", 3800),
      mk("2-3rd & 4th Horns in F", 3970),
    ]
    const secondary = [
      mk("5 Basses", 3800),
      mk("3 Timpani, Bells & Chimes", 3970),
    ]
    const merged = mergeRawLines(original, secondary)
    expect(merged.map((l) => l.text).sort()).toEqual([
      "2-3rd & 4th Horns in F",
      "3 Timpani, Bells & Chimes",
      "3-3rd Bb Cornet",
      "5 Basses",
    ])
  })

  it("tolerates minor OCR noise (l vs 1)", () => {
    const original = [mk("2-1st & 2nd Horns in F", 3882)]
    const secondary = [mk("2-lst & 2nd Horns in F", 3884)]
    const merged = mergeRawLines(original, secondary)
    expect(merged).toHaveLength(1)
  })

  it("prefers secondary reading when original has no instrument keyword", () => {
    const original = [mk("1st", 100)]
    const secondary = [mk("1st Bb Clarinet", 102)]
    const merged = mergeRawLines(original, secondary)
    expect(merged).toHaveLength(1)
    expect(merged[0].text).toBe("1st Bb Clarinet")
  })

  it("appends unmatched secondary lines as new detections", () => {
    const original = [mk("1st Bb Clarinet", 100)]
    const secondary = [mk("2nd Bb Clarinet", 200)]
    const merged = mergeRawLines(original, secondary)
    expect(merged).toHaveLength(2)
  })
})

describe("executeExtractStage staff width", () => {
  /** A white page with `staves` drawn staves, each `share` of the page wide. */
  async function drawnPage(staves: number, share: number): Promise<Buffer> {
    const sharp = (await import("sharp")).default
    const width = 1000
    const height = 1400
    const gray = Buffer.alloc(width * height, 255)
    const left = Math.round((width * (1 - share)) / 2)
    const right = left + Math.round(width * share)
    for (let s = 0; s < staves; s++) {
      for (let line = 0; line < 5; line++) {
        const top = 200 + s * 180 + line * 12
        for (let y = top; y < top + 2; y++) gray.fill(0, y * width + left, y * width + right)
      }
    }
    return sharp(gray, { raw: { width, height, channels: 1 } }).png().toBuffer()
  }
  const noText = { name: "none", available: async () => true, detect: async () => [], recognize: async () => "" }

  it("stores how long the staves are, as a share of the page", { timeout: 30_000 }, async () => {
    const result = await executeExtractStage({ cleanedBuffer: await drawnPage(6, 0.8), ocr: noText })
    expect(result.staffWidth).not.toBeNull()
    expect(result.staffWidth!).toBeGreaterThan(0.79)
    expect(result.staffWidth!).toBeLessThan(0.81)
  })

  it("stores null for a page with no staves", { timeout: 30_000 }, async () => {
    const result = await executeExtractStage({ cleanedBuffer: await drawnPage(0, 0.8), ocr: noText })
    expect(result.staffWidth).toBeNull()
  })
})
