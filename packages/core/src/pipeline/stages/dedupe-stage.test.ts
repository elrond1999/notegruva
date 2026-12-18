import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { computeDHash, hammingDistance, DHASH_THRESHOLD } from "@notegruva/image"
import { textSimilarity, TEXT_SIMILARITY_THRESHOLD } from "../../text/similarity.js"
import { executeDedupeStage } from "./dedupe-stage.js"
import { boxesOf, loadScoreScans, type ScoreScanName } from "./fixtures/score-page-scans.js"
import { hasFixtures, privateFixtures } from "../../../../../test-support/private-fixtures.js"

const fixturesDir = privateFixtures(join(import.meta.dirname, "fixtures"))
const dupl1 = join(fixturesDir, "dupl-1.png")
const dupl2 = join(fixturesDir, "dupl-2.png")
const rescan1 = join(fixturesDir, "dedupe-rescan-1.png")
const rescan2 = join(fixturesDir, "dedupe-rescan-2.png")
const rescan3 = join(fixturesDir, "dedupe-rescan-3.png")
const clarinetRescan1 = join(fixturesDir, "clarinet-rescan-1.png")
const clarinetRescan2 = join(fixturesDir, "clarinet-rescan-2.png")
const clarinetRescan3 = join(fixturesDir, "clarinet-rescan-3.png")

// OCR text samples extracted from the two images — same title/composer,
// but different instrument parts (Trumpet in Bb 2 vs Trumpet in Bb 3)
const ocrText1 = "Trumpet in Bb 2 Den store stjerna Svein Gundersen Trygve Hoff Arr Idar Torskangerpoll Moderato"
const ocrText2 = "Trumpet in Bb 3 Den store stjerna Svein Gundersen Trygve Hoff Arr Idar Torskangerpoll Moderato"

describe("dedupe-stage", () => {
  describe("image hashing (dHash)", () => {
    it.skipIf(!hasFixtures(dupl1, dupl2))("similar but distinct pages have hamming distance above threshold", async () => {
      const buf1 = readFileSync(dupl1)
      const buf2 = readFileSync(dupl2)
      const [h1, h2] = await Promise.all([computeDHash(buf1), computeDHash(buf2)])
      const dist = hammingDistance(h1, h2)

      expect(dist).toBeGreaterThan(DHASH_THRESHOLD)
    })

    it.skipIf(!hasFixtures(dupl1))("identical images have hamming distance of 0", async () => {
      const buf = readFileSync(dupl1)
      const [h1, h2] = await Promise.all([computeDHash(buf), computeDHash(buf)])
      expect(hammingDistance(h1, h2)).toBe(0)
    })
  })

  describe("text similarity", () => {
    it("nearly identical OCR text (different part numbers) is still highly similar", () => {
      const sim = textSimilarity(ocrText1, ocrText2)
      expect(sim).toBeGreaterThan(0.9)
    })

    it("identical text has similarity of 1", () => {
      expect(textSimilarity(ocrText1, ocrText1)).toBe(1)
    })

    it("completely different text has low similarity", () => {
      expect(textSimilarity("hello world", "foo bar baz qux")).toBeLessThan(0.3)
    })
  })

  describe("executeDedupeStage", () => {
    it.skipIf(!hasFixtures(dupl1, dupl2))("does NOT mark similar-but-distinct pages as duplicates", async () => {
      const buf1 = readFileSync(dupl1)
      const buf2 = readFileSync(dupl2)

      const result = await executeDedupeStage({
        files: [
          { fileId: "file-1", ocrText: ocrText1, imageBuffer: buf1 },
          { fileId: "file-2", ocrText: ocrText2, imageBuffer: buf2 },
        ],
      })

      expect(result.duplicates).toHaveLength(0)
    })

    it.skipIf(!hasFixtures(dupl1))("marks true duplicates (identical image and text)", async () => {
      const buf = readFileSync(dupl1)

      const result = await executeDedupeStage({
        files: [
          { fileId: "file-1", ocrText: ocrText1, imageBuffer: buf },
          { fileId: "file-2", ocrText: ocrText1, imageBuffer: buf },
        ],
      })

      expect(result.duplicates).toHaveLength(1)
      expect(result.duplicates[0]).toMatchObject({
        fileId: "file-2",
        duplicateOfId: "file-1",
      })
    })

    it.skipIf(!hasFixtures(dupl1, dupl2))("flags duplicates when text is identical even if images differ", async () => {
      const buf1 = readFileSync(dupl1)
      const buf2 = readFileSync(dupl2)

      // Same text for both, different images — identical text overrides image gate
      const result = await executeDedupeStage({
        files: [
          { fileId: "file-1", ocrText: ocrText1, imageBuffer: buf1 },
          { fileId: "file-2", ocrText: ocrText1, imageBuffer: buf2 },
        ],
      })

      expect(result.duplicates).toHaveLength(1)
    })

    it.skipIf(!hasFixtures(dupl1))("does not flag pages with different instrument identities as duplicates even if identical", async () => {
      const buf = readFileSync(dupl1)

      const result = await executeDedupeStage({
        files: [
          {
            fileId: "file-1",
            ocrText: ocrText1,
            imageBuffer: buf,
            instruments: [{ name: "trumpet", key: "Bb", voice: 2, raw: "Trumpet in Bb 2" }],
          },
          {
            fileId: "file-2",
            ocrText: ocrText1,
            imageBuffer: buf,
            instruments: [{ name: "trumpet", key: "Bb", voice: 3, raw: "Trumpet in Bb 3" }],
          },
        ],
      })

      expect(result.duplicates).toHaveLength(0)
    })

    it.skipIf(!hasFixtures(dupl1))("still flags true duplicates when instruments match", async () => {
      const buf = readFileSync(dupl1)

      const result = await executeDedupeStage({
        files: [
          {
            fileId: "file-1",
            ocrText: ocrText1,
            imageBuffer: buf,
            instruments: [{ name: "trumpet", key: "Bb", voice: 2, raw: "Trumpet in Bb 2" }],
          },
          {
            fileId: "file-2",
            ocrText: ocrText1,
            imageBuffer: buf,
            instruments: [{ name: "trumpet", key: "Bb", voice: 2, raw: "Trumpet in Bb 2" }],
          },
        ],
      })

      expect(result.duplicates).toHaveLength(1)
    })

    // Re-scans of the same page: images are nearly identical (dHash distance 2)
    // but OCR on sheet music is noisy — different scans produce different text.
    // The current dual-gate (image AND text) fails when OCR differs too much.

    // Realistic OCR from three scans of the same Clarinet in Bb-3 page.
    // Scan quality and OCR noise cause different text to be extracted each time.
    const ocrRescan1 =
      "Clarinet in Bb 3 Den store stjerna Svein Gundersen Trygve Hoff Arr Idar Torskangerpoll Moderato 10 f 25 p 35 3 mf 50 59 8 71 78 92 Molto rit mp ISMN 979 0 2617 0363 5 Copyright Norsk Noteservice as Oslo"
    const ocrRescan2 =
      "Clarinet in Bb 3 Den store stjerna Svein Gundersen Trygve Hoff Arr Idar Torskangerpoll Moderato f p 35 mf 59 71 92 Molto rit mp Copyright Norsk Noteservice Oslo"
    const ocrRescan3 =
      "Clarinet in B 3 Den store stjema Svein Gundersen Trygve Hoff Torskangerpol Moderato 10 59 71 92 Molto rit"

    it.skipIf(!hasFixtures(rescan1, rescan2, rescan3))("marks re-scans of the same page as duplicates despite OCR variation", async () => {
      const buf1 = readFileSync(rescan1)
      const buf2 = readFileSync(rescan2)
      const buf3 = readFileSync(rescan3)

      const result = await executeDedupeStage({
        files: [
          { fileId: "rescan-1", ocrText: ocrRescan1, imageBuffer: buf1 },
          { fileId: "rescan-2", ocrText: ocrRescan2, imageBuffer: buf2 },
          { fileId: "rescan-3", ocrText: ocrRescan3, imageBuffer: buf3 },
        ],
      })

      expect(result.duplicates).toHaveLength(2)
      expect(result.duplicates).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ fileId: "rescan-2", duplicateOfId: "rescan-1" }),
          expect.objectContaining({ fileId: "rescan-3", duplicateOfId: "rescan-1" }),
        ]),
      )
    })

    // Clarinet re-scans: same page scanned 3 times with slightly different
    // scan quality/positioning. After orient+clean+preview, dHash distances
    // can reach 4-5 on the WebP preview. The graduated text threshold must
    // allow these through when OCR text matches.
    it.skipIf(!hasFixtures(clarinetRescan1, clarinetRescan2, clarinetRescan3))("marks clarinet re-scans as duplicates with matching OCR text", async () => {
      const buf1 = readFileSync(clarinetRescan1)
      const buf2 = readFileSync(clarinetRescan2)
      const buf3 = readFileSync(clarinetRescan3)
      const ocrText = "Clarinet in Bb 3\nDen store stjerna\nSvein Gundersen/Trygve Hoff\nArr: Idar Torskangerpoll"

      const result = await executeDedupeStage({
        files: [
          { fileId: "cl-1", ocrText, imageBuffer: buf1 },
          { fileId: "cl-2", ocrText, imageBuffer: buf2 },
          { fileId: "cl-3", ocrText, imageBuffer: buf3 },
        ],
      })

      expect(result.duplicates).toHaveLength(2)
      expect(result.duplicates).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ fileId: "cl-2", duplicateOfId: "cl-1" }),
          expect.objectContaining({ fileId: "cl-3", duplicateOfId: "cl-1" }),
        ]),
      )
    })

    it.skipIf(!hasFixtures(dupl1, dupl2))("marks pages with identical text as duplicates even when images differ", async () => {
      const buf1 = readFileSync(dupl1)
      const buf2 = readFileSync(dupl2)
      const ocrText = "Flute\nDen store stjerna\nSvein Gundersen/Trygve Hoff\nArr: Idar Torskangerpoll"

      // dupl-1 and dupl-2 have high image distance (dHash > threshold),
      // but identical text should override the image gate.
      const result = await executeDedupeStage({
        files: [
          { fileId: "file-1", ocrText, imageBuffer: buf1 },
          { fileId: "file-2", ocrText, imageBuffer: buf2 },
        ],
      })

      expect(result.duplicates).toHaveLength(1)
      expect(result.duplicates[0]).toMatchObject({
        fileId: "file-2",
        duplicateOfId: "file-1",
        textSimilarity: 1,
      })
    })

    it.skipIf(!hasFixtures(dupl1))("does not flag pages with identical text but different instruments as duplicates", async () => {
      const buf = readFileSync(dupl1)
      const ocrText = "Den store stjerna\nSvein Gundersen/Trygve Hoff\nArr: Idar Torskangerpoll"

      const result = await executeDedupeStage({
        files: [
          {
            fileId: "file-1",
            ocrText,
            imageBuffer: buf,
            instruments: [{ name: "trumpet", key: "Bb", voice: 2, raw: "Trumpet in Bb 2" }],
          },
          {
            fileId: "file-2",
            ocrText,
            imageBuffer: buf,
            instruments: [{ name: "trumpet", key: "Bb", voice: 3, raw: "Trumpet in Bb 3" }],
          },
        ],
      })

      expect(result.duplicates).toHaveLength(0)
    })

    it.skipIf(!hasFixtures(dupl1))("does not flag duplicates when only images match but text differs", async () => {
      const buf = readFileSync(dupl1)

      const result = await executeDedupeStage({
        files: [
          { fileId: "file-1", ocrText: "Trumpet in Bb 2 Den store stjerna", imageBuffer: buf },
          { fileId: "file-2", ocrText: "Completely different text about something else", imageBuffer: buf },
        ],
      })

      expect(result.duplicates).toHaveLength(0)
    })
  })

  describe("boilerplate-dominated false positives", () => {
    // Five different parts whose OCR is mostly shared "arranged by …" /
    // "Light and Spiritedly" header and only differ in one short
    // instrument-label line. Without boilerplate stripping the bigram-Dice
    // score lands above the graduated threshold and they all collapse
    // onto the first page (the Loch Lomond regression).
    const sharedHeader = [
      "Loch Lomond",
      "arranged by Sammy Nestico",
      "Light and Spiritedly",
      "Copyright 1965 by Dedrick Bros Music Co",
      "All rights reserved International copyright secured",
    ].join("\n")

    const buildPage = (uniqueLine: string): string =>
      `${uniqueLine}\n${sharedHeader}`

    it.skipIf(!hasFixtures(rescan1, rescan2, rescan3, dupl1, dupl2))("does not collapse different instruments that share boilerplate", async () => {
      const buf1 = readFileSync(rescan1)
      const buf2 = readFileSync(rescan2)
      const buf3 = readFileSync(rescan3)
      const bufA = readFileSync(dupl1)
      const bufB = readFileSync(dupl2)

      const result = await executeDedupeStage({
        files: [
          { fileId: "flute-1", ocrText: buildPage("1st Flute"), imageBuffer: buf1 },
          { fileId: "oboe-1", ocrText: buildPage("1st Oboe"), imageBuffer: buf2 },
          { fileId: "clarinet-1", ocrText: buildPage("1st Clarinet"), imageBuffer: buf3 },
          { fileId: "trombone-1", ocrText: buildPage("1st Trombone"), imageBuffer: bufA },
          { fileId: "horn-1", ocrText: buildPage("1st Horn"), imageBuffer: bufB },
        ],
      })

      expect(result.duplicates).toHaveLength(0)
      // The set-wide boilerplate lines should be in the diagnostic output
      expect(result.boilerplateLines).toContain("arranged by sammy nestico")
      expect(result.boilerplateLines).toContain("light and spiritedly")
      // Per-page instrument labels must NOT be classified as boilerplate
      expect(result.boilerplateLines).not.toContain("1st flute")
      expect(result.boilerplateLines).not.toContain("1st oboe")
    })

    it.skipIf(!hasFixtures(clarinetRescan1, clarinetRescan2, clarinetRescan3, dupl1))("still flags genuine rescans embedded in a boilerplate-heavy set", async () => {
      const buf1 = readFileSync(clarinetRescan1)
      const buf2 = readFileSync(clarinetRescan2)
      const buf3 = readFileSync(clarinetRescan3)
      const otherBuf = readFileSync(dupl1)

      // 3 rescans of the same Clarinet page + 2 unrelated instruments,
      // all sharing the same boilerplate footer.
      const result = await executeDedupeStage({
        files: [
          { fileId: "clarinet-a", ocrText: buildPage("1st Clarinet"), imageBuffer: buf1 },
          { fileId: "clarinet-b", ocrText: buildPage("1st Clarinet"), imageBuffer: buf2 },
          { fileId: "clarinet-c", ocrText: buildPage("1st Clarinet"), imageBuffer: buf3 },
          { fileId: "other-1", ocrText: buildPage("1st Flute"), imageBuffer: otherBuf },
          { fileId: "other-2", ocrText: buildPage("1st Oboe"), imageBuffer: otherBuf },
        ],
      })

      const dupTargets = new Map(result.duplicates.map((d) => [d.fileId, d.duplicateOfId]))
      expect(dupTargets.get("clarinet-b")).toBe("clarinet-a")
      expect(dupTargets.get("clarinet-c")).toBe("clarinet-a")
      // Different-instrument pages must not be marked as duplicates of clarinet
      expect(dupTargets.has("other-1")).toBe(false)
      expect(dupTargets.has("other-2")).toBe(false)
    })

    it.skipIf(!hasFixtures(dupl1, dupl2))("does not collapse different pages that strip to empty + dHash 3-5", async () => {
      // After boilerplate stripping both pages have nothing unique left,
      // so textSim is mechanically 1.0 (empty == empty). The dHash between
      // these two unrelated pages is well within the normal threshold
      // (here 6 — but the bug manifested at 3 on the live set), and
      // without the empty/empty-tight-image-gate they'd collapse anyway.
      const buf1 = readFileSync(dupl1)
      const buf2 = readFileSync(dupl2)

      // 5 pages all sharing a 5-line boilerplate header. Pages 1 and 2
      // additionally carry a 1-line unique label (so they pass the
      // 4-char floor of detectBoilerplateLines for their unique line).
      // Pages 3-5 are all-boilerplate, with two different images
      // (page 3 == page 4 image; page 5 different).
      const sharedHeader = [
        "Loch Lomond",
        "arranged by Sammy Nestico",
        "Light and Spiritedly",
        "Copyright 1965 by Dedrick Bros Music Co",
        "All rights reserved International copyright secured",
      ].join("\n")

      const result = await executeDedupeStage({
        files: [
          { fileId: "labeled-1", ocrText: `1st Flute\n${sharedHeader}`, imageBuffer: buf1 },
          { fileId: "labeled-2", ocrText: `1st Oboe\n${sharedHeader}`, imageBuffer: buf2 },
          { fileId: "empty-A", ocrText: sharedHeader, imageBuffer: buf1 },
          { fileId: "empty-B", ocrText: sharedHeader, imageBuffer: buf2 },
        ],
      })

      // Same-image content-poor pair (empty-A vs labeled-1, both use buf1):
      //   labeled-1 has unique line so stripped is "1st flute" (Dice with
      //   empty is 0); content-poor fallback skipped on text.
      // Different-image empty/empty pair (empty-A vs empty-B): even
      //   though stripped Dice is 1.0, dHash distance between buf1 and
      //   buf2 is well above EMPTY_STRIPPED_DHASH_MAX (=2) — must skip.
      const dupTargets = new Map(result.duplicates.map((d) => [d.fileId, d.duplicateOfId]))
      expect(dupTargets.has("empty-B")).toBe(false)
      expect(dupTargets.has("labeled-2")).toBe(false)
    })

    it.skipIf(!hasFixtures(dupl1, dupl2))("emits no boilerplate set when nothing recurs across the set", async () => {
      // Two pages — below the 3-page minimum; the heuristic stays off
      const buf1 = readFileSync(dupl1)
      const buf2 = readFileSync(dupl2)

      const result = await executeDedupeStage({
        files: [
          { fileId: "file-1", ocrText: ocrText1, imageBuffer: buf1 },
          { fileId: "file-2", ocrText: ocrText2, imageBuffer: buf2 },
        ],
      })

      expect(result.boilerplateLines).toEqual([])
      expect(result.duplicates).toHaveLength(0)
    })

    it("does not collapse page-1 and page-2 of the same voice when stripping leaves only the shared instrument label and dHash is far apart", async () => {
      // Real-world regression (A Starlit Fantasy, Eb Baritone Saxophone):
      // page 1 of the voice carries the full title block; page 2 carries
      // only the instrument header. The set-wide title/arranger/composer
      // lines get stripped, leaving both pages with just "Eb Baritone
      // Saxophone" — stripped Dice 1.0. dHash distance is 22 bits — clearly
      // a different physical sheet. The TEXT_NEAR_IDENTICAL bypass must
      // still respect a wide image cap.
      const PAGE1_HASH = "e4b4b69692b2ace8"
      const PAGE2_HASH = "f2b28aaaa6da9e96" // 28 bits from PAGE1_HASH
      const FILLER_A = "0000000000000000"
      const FILLER_B = "ffff000000000000"
      const FILLER_C = "0000ffff00000000"

      const sharedHeader = [
        "A STARLIT FANTASY",
        "Arranged by",
        "ROBERT HAWKINS",
      ].join("\n")
      const fillerInstrument = (label: string): string =>
        `${sharedHeader}\n${label}`

      const result = await executeDedupeStage({
        files: [
          { fileId: "bari-p1", ocrText: fillerInstrument("Eb Baritone Saxophone"), imageHash: PAGE1_HASH },
          { fileId: "bari-p2", ocrText: "Eb Baritone Saxophone", imageHash: PAGE2_HASH },
          // Filler pages so the shared title block is detected as boilerplate.
          { fileId: "flute", ocrText: fillerInstrument("1st Flute in C"), imageHash: FILLER_A },
          { fileId: "clarinet", ocrText: fillerInstrument("1st Bb Clarinet"), imageHash: FILLER_B },
          { fileId: "horn", ocrText: fillerInstrument("1st Eb Horn"), imageHash: FILLER_C },
        ],
      })

      // Confirm the boilerplate stripping actually fired — otherwise the
      // test isn't exercising the bypass path.
      expect(result.boilerplateLines).toEqual(
        expect.arrayContaining(["a starlit fantasy", "arranged by", "robert hawkins"]),
      )

      const dupIds = new Set(result.duplicates.map((d) => d.fileId))
      expect(dupIds.has("bari-p2")).toBe(false)
    })
  })
})

describe("pages with no header text", () => {
  // A part page often has no text left after the spatial filter: its label
  // sits in the left margin. Such pages are compared by their image alone.
  const HASH = "0f0f0f0f0f0f0f0f"
  const TWO_BITS_OFF = "0f0f0f0f0f0f0f0c"
  const THREE_BITS_OFF = "0f0f0f0f0f0f0f08"

  it("pairs two of them when the images are near-identical", async () => {
    const result = await executeDedupeStage({
      files: [
        { fileId: "scan-1", ocrText: "", imageHash: HASH },
        { fileId: "scan-2", ocrText: "", imageHash: TWO_BITS_OFF },
      ],
    })
    expect(result.duplicates).toMatchObject([{ fileId: "scan-2", duplicateOfId: "scan-1", imageDistance: 2 }])
  })

  it("does not pair them on the looser distance that pages with text get", async () => {
    const result = await executeDedupeStage({
      files: [
        { fileId: "oboe", ocrText: "", imageHash: HASH },
        { fileId: "flute", ocrText: "", imageHash: THREE_BITS_OFF },
      ],
    })
    expect(result.duplicates).toHaveLength(0)
  })

  it("does not pair one with a page that has text of its own", async () => {
    const result = await executeDedupeStage({
      files: [
        { fileId: "with-text", ocrText: "1st Flute in C, a part page with a header that was read", imageHash: HASH },
        { fileId: "no-text", ocrText: "", imageHash: HASH },
      ],
    })
    expect(result.duplicates).toHaveLength(0)
  })

  it("leaves them out of the count of what repeats across the set", async () => {
    const header = "Loch Lomond\narranged by Sammy Nestico"
    const withText = ["1st Flute", "1st Oboe", "1st Clarinet", "1st Horn"].map((label, i) => ({
      fileId: `text-${i}`,
      ocrText: `${label}\n${header}`,
      imageHash: `${i}${i}00ff00ff00ff00`,
    }))
    // Twenty pages with no text: counted, they would put the header's four
    // pages under the share a repeated line needs.
    const noText = Array.from({ length: 20 }, (_, i) => ({
      fileId: `empty-${i}`,
      ocrText: "",
      imageHash: `ff${i.toString(16).padStart(2, "0")}aa55aa55aa55`,
    }))
    const result = await executeDedupeStage({ files: [...withText, ...noText] })
    expect(result.boilerplateLines).toEqual(expect.arrayContaining(["loch lomond", "arranged by sammy nestico"]))
  })
})


describe("two scans of a score page", () => {
  // Real score pages with their OCR boxes and image hashes, see
  // fixtures/score-page-scans.ts.
  const scans = loadScoreScans()
  // No header text: on a score it is the title, which every page repeats and
  // the stage strips as boilerplate, so the pages are left with none.
  const scorePage = (name: ScoreScanName) => ({
    fileId: name,
    ocrText: "",
    imageHash: scans[name].imageHash,
    scoreBoxes: boxesOf(scans[name]),
  })

  it("pairs them by where their OCR boxes sit, which image and text alone do not", async () => {
    const result = await executeDedupeStage({
      files: [scorePage("homeForChristmasP4"), scorePage("homeForChristmasP4Rescan")],
    })
    expect(result.duplicates).toMatchObject([
      { fileId: "homeForChristmasP4Rescan", duplicateOfId: "homeForChristmasP4", imageDistance: 4 },
    ])
    expect(result.comparisons[0].scoreMatch).toBeGreaterThan(0.24)

    // Without the boxes the same two pages stay apart.
    const plain = await executeDedupeStage({
      files: [scorePage("homeForChristmasP4"), scorePage("homeForChristmasP4Rescan")].map(({ scoreBoxes: _, ...rest }) => rest),
    })
    expect(plain.duplicates).toHaveLength(0)
  })

  it("pairs each page with its own scan in a score scanned twice", async () => {
    const result = await executeDedupeStage({
      files: [
        scorePage("homeForChristmasP2"),
        scorePage("homeForChristmasP4"),
        scorePage("homeForChristmasP7"),
        scorePage("homeForChristmasP2Rescan"),
        scorePage("homeForChristmasP4Rescan"),
      ],
    })
    expect(result.duplicates.map((d) => [d.fileId, d.duplicateOfId])).toEqual([
      ["homeForChristmasP2Rescan", "homeForChristmasP2"],
      ["homeForChristmasP4Rescan", "homeForChristmasP4"],
    ])
  })

  it("does not pair two pages of one section printed alike, far apart in image", async () => {
    const result = await executeDedupeStage({
      files: [scorePage("mamboP20"), scorePage("mamboP21")],
    })
    expect(result.comparisons[0].imageDistance).toBeGreaterThan(10)
    expect(result.duplicates).toHaveLength(0)
  })

  it("does not compare a score page by its boxes with a page that is no score", async () => {
    const result = await executeDedupeStage({
      files: [scorePage("homeForChristmasP4"), { ...scorePage("homeForChristmasP4Rescan"), scoreBoxes: undefined }],
    })
    expect(result.duplicates).toHaveLength(0)
    expect(result.comparisons[0].scoreMatch).toBeUndefined()
  })
})

describe("two parts that also share a word read as an instrument", () => {
  // A medley prints its song titles on every part ("The Bells of Notre
  // Dame"), and the parser reads "bells" in it on every page. Page 1 of
  // Trombone 1 and of Trombone 2 then share "bells" and differ only in "1"
  // and "2" (set t3KMWoGHgsznH2yFjiPY8, 2026-11-19).
  const HASH = "0f0f0f0f0f0f0f0f"
  const FOUR_BITS_OFF = "0f0f0f0f0f0f0f00"
  const text = (voice: string) =>
    `THE HUNCHBACK OF NOTRE DAME Soundtrack Highlights TROMBONE ${voice} Music by ALAN MENKEN Arranged by CALVIN CUSTER "The Bells Of Notre Dame"`
  const bells = { name: "bells", key: "", voice: 1, raw: '"The Bells Of Notre Dame"' }
  const page = (fileId: string, voice: number, extra: { clef?: "treble" | "bass"; hash?: string } = {}) => ({
    fileId,
    ocrText: text(String(voice)),
    imageHash: extra.hash ?? HASH,
    instruments: [{ name: "trombone", key: "", voice, raw: `TROMBONE ${voice}`, ...(extra.clef ? { clef: extra.clef } : {}) }, bells],
  })

  it("does not pair two voices of one instrument", async () => {
    const result = await executeDedupeStage({ files: [page("trb-1", 1), page("trb-2", 2, { hash: FOUR_BITS_OFF })] })
    expect(result.duplicates).toEqual([])
    // "TROMBONE 1" and "TROMBONE 2" differ in a number: the part-line rule
    // is asked first and already keeps them apart (page-identity.ts).
    expect(result.comparisons[0].result).toBe("skipped-part-lines")
  })

  it("does not pair two voices whose label lines show no number", async () => {
    const roman = (fileId: string, voice: number, numeral: string, hash: string) => ({
      ...page(fileId, voice, { hash }),
      instruments: [{ name: "trombone", key: "", voice, raw: `TROMBONE ${numeral}` }, bells],
    })
    const result = await executeDedupeStage({ files: [roman("trb-1", 1, "I", HASH), roman("trb-2", 2, "II", FOUR_BITS_OFF)] })
    expect(result.duplicates).toEqual([])
    expect(result.comparisons[0].result).toBe("skipped-instrument")
  })

  it("does not pair one voice printed in two clefs", async () => {
    const result = await executeDedupeStage({ files: [page("tc", 1, { clef: "treble" }), page("bc", 1, { clef: "bass" })] })
    expect(result.duplicates).toEqual([])
  })

  it("still pairs two scans of one voice", async () => {
    const result = await executeDedupeStage({ files: [page("scan-1", 2), page("scan-2", 2, { hash: FOUR_BITS_OFF })] })
    expect(result.duplicates).toMatchObject([{ fileId: "scan-2", duplicateOfId: "scan-1" }])
  })

  it("still pairs two scans of one voice when the stray entries read other voices", async () => {
    const scan = (fileId: string, strayVoice: number) => ({
      ...page(fileId, 2),
      instruments: [{ name: "clarinet", key: "Bb", voice: 2, raw: "B CLARINET 2" }, { ...bells, voice: strayVoice }],
    })
    const result = await executeDedupeStage({ files: [scan("scan-1", 2), scan("scan-2", 1)] })
    expect(result.duplicates).toHaveLength(1)
  })

  it("still pairs a scan whose clef was read with one where it was not", async () => {
    const result = await executeDedupeStage({ files: [page("scan-1", 1, { clef: "treble" }), page("scan-2", 1)] })
    expect(result.duplicates).toHaveLength(1)
  })
})

describe("pages that print different music", () => {
  // Every page of one part of a song book has the same layout, and two parts
  // of an arrangement can print the same words but for a number. Same image,
  // near-identical text: only what the page prints tells them apart
  // (page-identity.ts; production, 2026-12-10).
  const HASH = "0f0f0f0f0f0f0f0f"
  const book = (fileId: string, ...titles: string[]) => {
    const rawLines = ["Part 1 in C", "18 Christmas Songs", ...titles, "mf", "Arr.: Jérôme Naulais"]
    return { fileId, ocrText: rawLines.join("\n"), imageHash: HASH, rawLines }
  }

  it("does not pair two songs of a song book", async () => {
    const result = await executeDedupeStage({
      files: [book("song-6", "6. Il Est Né Le Divin Enfant"), book("song-15", "15. Il Est Né Le Divin Enfant")],
    })
    expect(result.duplicates).toEqual([])
    expect(result.comparisons[0].result).toBe("skipped-titles")
  })

  it("still pairs two scans of one song", async () => {
    const result = await executeDedupeStage({
      files: [book("scan-1", "6. Il Est Né Le Divin Enfant"), book("scan-2", "6. Il Est Né Le Divin Enfant")],
    })
    expect(result.duplicates.map((d) => [d.fileId, d.duplicateOfId])).toEqual([["scan-2", "scan-1"]])
  })

  it("still pairs two scans of a page that holds two songs when one scan read only one title", async () => {
    const result = await executeDedupeStage({
      files: [book("scan-1", "6. Il Est Né Le Divin Enfant", "7. Jingle Bells"), book("scan-2", "6. Il Est Né Le Divin Enfant", "7 Jingle Bells")],
    })
    expect(result.duplicates.map((d) => [d.fileId, d.duplicateOfId])).toEqual([["scan-2", "scan-1"]])
  })

  it("does not pair two score pages of different songs, whatever their boxes say", async () => {
    // The box match pairs two score pages by where their text sits, and two
    // songs of one book are laid out alike (a song book in production, 2026-12-10).
    const boxes = (title: string) =>
      [title, "Piano", "1 in C", "2 in C", "3 in C", "4 in C", "5 in C"].map((text, i) => ({ text, centerX: 100, centerY: 100 + 150 * i, height: 20 }))
    const score = (fileId: string, title: string) => ({ ...book(fileId, title), scoreBoxes: boxes(title) })
    const twoScans = await executeDedupeStage({ files: [score("a", "2. Good King Wenceslas"), score("b", "2. Good King Wenceslas")] })
    expect(twoScans.duplicates).toHaveLength(1)
    const twoSongs = await executeDedupeStage({ files: [score("a", "2. Good King Wenceslas"), score("b", "13. Good King Wenceslas")] })
    expect(twoSongs.duplicates).toEqual([])
  })

  it("does not pair two parts whose part lines differ", async () => {
    const part = (fileId: string, n: number) => {
      const rawLines = ["IT'S BEGINNING TO LOOK", "LIKE CHRISTMAS", `PART ${n}`, "F Horn", "Arranged by MICHAEL BROWN"]
      return {
        fileId,
        ocrText: rawLines.join("\n"),
        imageHash: HASH,
        rawLines,
        instruments: [{ name: "horn", key: "F", voice: 1, raw: "F Horn" }],
      }
    }
    const result = await executeDedupeStage({ files: [part("part-3", 3), part("part-4", 4)] })
    expect(result.duplicates).toEqual([])
    expect(result.comparisons[0].result).toBe("skipped-part-lines")
    const scans = await executeDedupeStage({ files: [part("scan-1", 3), part("scan-2", 3)] })
    expect(scans.duplicates).toHaveLength(1)
  })
})
