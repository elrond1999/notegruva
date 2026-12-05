import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import sharp from "sharp"
import { detectVerticalSplits } from "./index.js"
import { orient } from "../orient/index.js"
import { clean } from "../clean/index.js"
import { executeExtractStage } from "../pipeline/stages/extract-stage.js"
import { hasPrivateFixtures, privateFixtures } from "../../../../test-support/private-fixtures.js"

const fixturesDir = privateFixtures(join(import.meta.dirname, "fixtures"))
const festtog = join(fixturesDir, "festtog-flute-oboe.png")
const festtog2 = join(fixturesDir, "festtog-flute-oboe-2.png")
const festtogSax = join(fixturesDir, "festtog-tenor-bariton-sax.png")
const lochBbBassClarinet = join(fixturesDir, "loch-lomond-bb-bass-clarinet.png")
const christmasJoyPercussion = join(fixturesDir, "christmas-joy-percussion-page-2.png")
const christmasSuitePercussionII = join(fixturesDir, "christmas-suite-percussion-ii.png")
const railRiffsScorePage = join(fixturesDir, "rail-riffs-score-page.png")
const snowWhiteCornet = join(fixturesDir, "snow-white-cornet-cue-label.png")

/**
 * Production runs orient → clean before the splitter so detection sees a
 * deskewed, cropped buffer (see docs/spec.md). Real-fixture tests mirror
 * that ordering. Synthetic tests construct already-flat buffers and skip
 * the prep — clean would just trim them differently for no benefit.
 */
async function prepCleanedPage(buffer: Buffer): Promise<Buffer> {
  const oriented = await orient(buffer)
  const cleaned = await clean(oriented.outputBuffer)
  return cleaned.outputBuffer
}

describe("detectVerticalSplits", () => {
  it.skipIf(!hasPrivateFixtures)("splits the festtog flute+oboe sheet into two halves", async () => {
    if (!existsSync(festtog)) return
    const cleaned = await prepCleanedPage(readFileSync(festtog))

    const result = await detectVerticalSplits(cleaned)
    const meta = await sharp(cleaned).metadata()
    const h = meta.height ?? 0

    expect(result.split).toBe(true)
    expect(result.parts).toHaveLength(2)
    expect(result.cuts).toHaveLength(1)

    // Cut should land roughly mid-page (between 40% and 60% of total height).
    const cut = result.cuts[0]
    expect(cut).toBeGreaterThan(h * 0.4)
    expect(cut).toBeLessThan(h * 0.6)

    // Each part is a valid PNG with sensible dimensions.
    for (const part of result.parts) {
      const partMeta = await sharp(part.buffer).metadata()
      expect(partMeta.width).toBe(meta.width)
      expect(partMeta.height).toBe(part.height)
      expect(part.height).toBeGreaterThan(h * 0.3)
    }

    // Sliced heights add up to the full cleaned page height.
    const totalHeight = result.parts.reduce((sum, p) => sum + p.height, 0)
    expect(totalHeight).toBe(h)
  }, 60_000)

  it.skipIf(!hasPrivateFixtures)("splits a second festtog flute+oboe scan (taller scan, narrower margins)", async () => {
    if (!existsSync(festtog2)) return
    const cleaned = await prepCleanedPage(readFileSync(festtog2))

    const result = await detectVerticalSplits(cleaned)
    const meta = await sharp(cleaned).metadata()
    const h = meta.height ?? 0

    expect(result.split).toBe(true)
    expect(result.parts).toHaveLength(2)
    expect(result.cuts).toHaveLength(1)

    const cut = result.cuts[0]
    expect(cut).toBeGreaterThan(h * 0.4)
    expect(cut).toBeLessThan(h * 0.6)
  }, 60_000)

  it.skipIf(!hasPrivateFixtures)("end-to-end (festtog 2): each split part OCRs to its own voice (Flute / Oboe)", async () => {
    if (!existsSync(festtog2)) return
    const cleaned = await prepCleanedPage(readFileSync(festtog2))

    const result = await detectVerticalSplits(cleaned)
    expect(result.split).toBe(true)
    expect(result.parts).toHaveLength(2)

    const ocrTexts: string[] = []
    for (const part of result.parts) {
      // Slices are already oriented + cleaned at the page level, so the
      // production path only runs extract here. The test mirrors that.
      const extract = await executeExtractStage({
        cleanedBuffer: part.buffer,
        imageType: "sheet",
      })
      const rawText = extract.rawLines
        .map((l) => l.text)
        .join("\n")
        .toLowerCase()
      ocrTexts.push(rawText)
    }

    const [topText, bottomText] = ocrTexts
    expect(topText).toMatch(/flute/i)
    expect(topText).not.toMatch(/oboe/i)
    expect(bottomText).toMatch(/oboe/i)
    expect(bottomText).not.toMatch(/flute/i)
  }, 120_000)

  it.skipIf(!hasPrivateFixtures)("end-to-end (festtog sax): each split part OCRs to its own voice (Tenor Sax / Baritone Sax)", async () => {
    if (!existsSync(festtogSax)) return
    const cleaned = await prepCleanedPage(readFileSync(festtogSax))

    const result = await detectVerticalSplits(cleaned)
    expect(result.split).toBe(true)
    expect(result.parts).toHaveLength(2)

    const ocrTexts: string[] = []
    for (const part of result.parts) {
      const extract = await executeExtractStage({
        cleanedBuffer: part.buffer,
        imageType: "sheet",
      })
      const rawText = extract.rawLines
        .map((l) => l.text)
        .join("\n")
        .toLowerCase()
      ocrTexts.push(rawText)
    }

    const [topText, bottomText] = ocrTexts
    expect(topText).toMatch(/tenor sax/i)
    expect(topText).not.toMatch(/bariton/i)
    expect(bottomText).toMatch(/bariton/i)
    expect(bottomText).not.toMatch(/tenor/i)
  }, 120_000)

  it("does not split a synthetic single-voice page with a footer", async () => {
    // One music region (rows 200..900) followed by a 50-row footer band of
    // text near the bottom — typical single-page layout that must not split.
    const w = 800
    const h = 1100
    const raw = Buffer.alloc(w * h, 250)

    // Draw 8 staff systems of 5 lines each (tight gap between lines, larger
    // gap between systems) inside the music region.
    let y = 200
    for (let sys = 0; sys < 8 && y < 900; sys++) {
      for (let line = 0; line < 5; line++) {
        const lineY = y + line * 8
        for (let x = 80; x < w - 80; x++) raw[lineY * w + x] = 30
      }
      y += 80
    }

    // Footer band: a thin row of text near the bottom (rows 1020..1030).
    for (let fy = 1020; fy < 1030; fy++) {
      for (let x = 200; x < 600; x += 4) raw[fy * w + x] = 30
    }

    const png = await sharp(raw, { raw: { width: w, height: h, channels: 1 } })
      .png()
      .toBuffer()

    const result = await detectVerticalSplits(png)
    expect(result.split).toBe(false)
    expect(result.parts).toHaveLength(0)
  })

  it.skipIf(!hasPrivateFixtures)("end-to-end: each split part OCRs to its own voice (Flute / Oboe)", async () => {
    if (!existsSync(festtog)) return
    const cleaned = await prepCleanedPage(readFileSync(festtog))

    const result = await detectVerticalSplits(cleaned)
    expect(result.split).toBe(true)
    expect(result.parts).toHaveLength(2)

    const ocrTexts: string[] = []
    for (const part of result.parts) {
      const extract = await executeExtractStage({
        cleanedBuffer: part.buffer,
        imageType: "sheet",
      })
      // Use rawLines so the test asserts what the OCR actually saw on the
      // cleaned half — the post-extract spatial filters drop everything in
      // the bottom half once music regions are detected, which would mask
      // the instrument label on a slim sheet.
      const rawText = extract.rawLines
        .map((l) => l.text)
        .join("\n")
        .toLowerCase()
      ocrTexts.push(rawText)
    }

    // Each part should land on a distinct instrument header — Flute on the
    // top slice, Oboe on the bottom slice.
    const [topText, bottomText] = ocrTexts
    expect(topText).toMatch(/flute/i)
    expect(topText).not.toMatch(/oboe/i)
    expect(bottomText).toMatch(/oboe/i)
    expect(bottomText).not.toMatch(/flute/i)
  }, 120_000)

  it("does not split a single-voice page where a tempo indicator above the first staff looks like a footer", async () => {
    // Reproduces a real-world false-positive: the trombone scans from
    // run 204biazjUfkfvkKN4nUR5 had a TITLE block, then a TEMPO indicator
    // ("A la marcia ♩=112" + accents + measure number) just above the
    // first staff, then 4 staves and a footer. The tempo region was thin
    // enough (h≈18 at AW=800) and had ≤3 ink bands, so it matched the
    // footer signature; the first music staff matched the header
    // signature (h≈45, bandCount=5). Without a structural guard the
    // splitter cut between tempo and staff 1, dropping 3 staves + the
    // real footer to del 2.
    const w = 800
    const h = 600
    const raw = Buffer.alloc(w * h, 250)

    // Title block: 3 short text bands (instrument label, bold title, subtitle).
    for (let y = 30; y < 36; y++) for (let x = 80; x < 200; x += 3) raw[y * w + x] = 30
    for (let y = 45; y < 60; y++) for (let x = 200; x < 600; x += 4) raw[y * w + x] = 30
    for (let y = 65; y < 70; y++) for (let x = 250; x < 550; x += 5) raw[y * w + x] = 30

    // Tempo indicator + accents: 3 thin bands matching footer pattern.
    for (let y = 110; y < 117; y++) for (let x = 100; x < 280; x += 5) raw[y * w + x] = 30
    for (let y = 122; y < 124; y++) for (let x = 200; x < 400; x += 8) raw[y * w + x] = 30
    for (let y = 128; y < 130; y++) for (let x = 350; x < 420; x += 6) raw[y * w + x] = 30

    // Four music staves (5 lines each, spaced 6px apart).
    const staffTops = [165, 260, 355, 450]
    for (const top of staffTops) {
      for (let line = 0; line < 5; line++) {
        const y = top + line * 6
        for (let x = 80; x < w - 80; x++) raw[y * w + x] = 30
      }
    }

    // Footer text: ISMN + copyright + URL.
    for (let y = 540; y < 545; y++) for (let x = 100; x < 250; x += 4) raw[y * w + x] = 30
    for (let y = 550; y < 554; y++) for (let x = 280; x < 520; x += 4) raw[y * w + x] = 30
    for (let y = 558; y < 562; y++) for (let x = 320; x < 480; x += 4) raw[y * w + x] = 30

    const png = await sharp(raw, { raw: { width: w, height: h, channels: 1 } })
      .png()
      .toBuffer()

    const result = await detectVerticalSplits(png)
    expect(result.split).toBe(false)
    expect(result.parts).toHaveLength(0)
  })

  it("does not split a synthetic single-voice page with uniformly wide gaps", async () => {
    // Page-level clean removes scanner margins, so gap fractions on a
    // single-voice page can run 8–12% of cleaned page height — comfortably
    // above MIN_INTERPAGE_GAP_FRACTION on its own. This simulates a
    // 4-staff trombone-shaped layout where the largest inter-staff gap
    // (12%) is only ~10% wider than the median, well below the relative
    // ratio threshold. Reproduces the pre-MIN_GAP_RATIO_TO_MEDIAN bug
    // where a single-voice page got cut between two of its own staves.
    const w = 800
    const h = 555
    const raw = Buffer.alloc(w * h, 250)

    // Header band (instrument label + title). Two thin text lines
    // close together → bandCount=2, total height ≈ 35 — qualifies as
    // a "staff" under the bandCount≥2/h≥30 rule.
    for (let y = 31; y < 35; y++) for (let x = 100; x < 700; x += 4) raw[y * w + x] = 30
    for (let y = 60; y < 66; y++) for (let x = 80; x < 720; x += 3) raw[y * w + x] = 30

    // Four staff systems. Each is a 30px-tall band with five lines.
    const staffTops = [115, 210, 305, 400]
    for (const top of staffTops) {
      for (let line = 0; line < 5; line++) {
        const y = top + line * 6
        for (let x = 80; x < w - 80; x++) raw[y * w + x] = 30
      }
    }

    // Footer text band — two short lines, like a copyright + ISMN line.
    for (let y = 502; y < 506; y++) for (let x = 200; x < 600; x += 4) raw[y * w + x] = 30
    for (let y = 514; y < 518; y++) for (let x = 220; x < 580; x += 4) raw[y * w + x] = 30

    const png = await sharp(raw, { raw: { width: w, height: h, channels: 1 } })
      .png()
      .toBuffer()

    const result = await detectVerticalSplits(png)
    expect(result.split).toBe(false)
    expect(result.parts).toHaveLength(0)
  })

  it.skipIf(!hasPrivateFixtures)("does not split a single-voice Percussion page with 'Sleigh Bells' inline annotations (Christmas Joy, real scan)", async () => {
    // Real-world regression from note set JTCbzhJaDMhgC1X0Xel7s: a single
    // "Percussion - 2" page (one staff cluster across two columns of
    // rehearsal sections, F–L) was being cut between sections G and H,
    // where a wider-than-typical staff-to-staff gap met the relative-gap
    // ratio. The OCR verifier accepted the cut because "Sleigh Bells",
    // written above the section-I staff as an inline part-change cue,
    // matches the canonical `bells` instrument — even though it sits
    // inside the bottom cluster's music region, not at the top of a new
    // voice. The bottom-cluster-top boundary check rejects this case
    // (matched label sits past the first staff of the lower cluster).
    if (!existsSync(christmasJoyPercussion)) return
    const cleaned = readFileSync(christmasJoyPercussion)

    const result = await detectVerticalSplits(cleaned)
    expect(result.split).toBe(false)
    expect(result.parts).toHaveLength(0)
    expect(result.cuts).toHaveLength(0)
  }, 60_000)

  it.skipIf(!hasPrivateFixtures)("does not split a page of a full score (Rail Riffs, real scan)", async () => {
    // Real-world regression from note set D_W2--6-eCTW3Z5tDM7mq: score
    // page 30 has wide gaps between its staff groups, and the staff labels
    // below the gap after "B. Sax." ("Tpts.", "Hns.") passed the gap check
    // as the next voice's header. The lower half was then filed as a "tuba"
    // part. A page that names every instrument (a score or an instrument
    // list) holds no part of its own, so it is never cut. The fixture is
    // the cleaned page rebuilt from the two stored slices; it is cut
    // without that check.
    if (!existsSync(railRiffsScorePage)) return
    const result = await detectVerticalSplits(readFileSync(railRiffsScorePage))
    expect(result.split).toBe(false)
    expect(result.cuts).toHaveLength(0)
  }, 120_000)

  it.skipIf(!hasPrivateFixtures)("does not split a single-voice Bb Bass Clarinet page (Loch Lomond, real scan)", async () => {
    // Real-world regression from note set _tnHDGlywi0I1Du8FQHMZ: a single
    // Bb Bass Clarinet page (one instrument label at top, eight music
    // staves below, copyright footer) was being cut between the title
    // block / tempo marking ("Light and Spiritedly / 2nd Bsn. cue") and
    // the first music staff, dropping the title onto del 1 and the
    // music onto del 2. The fixture is the post-orient+clean buffer
    // (3268×4354) reconstructed from the two stored slices, so it's fed
    // directly to detectVerticalSplits without re-running orient/clean.
    if (!existsSync(lochBbBassClarinet)) return
    const cleaned = readFileSync(lochBbBassClarinet)

    const result = await detectVerticalSplits(cleaned)
    expect(result.split).toBe(false)
    expect(result.parts).toHaveLength(0)
    expect(result.cuts).toHaveLength(0)
  }, 60_000)

  it.skipIf(!hasPrivateFixtures)("does not split a multi-song Percussion II page (A Christmas Suite, real scan)", async () => {
    // Real-world regression from note set Dxs3xoHScXP3nFWei6ykt: a suite
    // part page stacks two movements ("O Come, Little Children" /
    // "Christmas Eve Canon"), each with its own bold title header. The
    // second movement's staff caption ("Finger Cymbals") sits below the
    // inter-movement gap and reads exactly like a new voice's label, so
    // the geometric heuristics and the header check both accepted a cut.
    // The same-voice veto rejects it: the page-top header ("Percussion II:
    // Finger Cymbals / Bells") already names the same (instrument, voice)
    // as the below-cut label. The fixture is the post-orient+clean buffer
    // reconstructed from the two stored slices, fed directly to
    // detectVerticalSplits without re-running orient/clean.
    if (!existsSync(christmasSuitePercussionII)) return
    const cleaned = readFileSync(christmasSuitePercussionII)

    const result = await detectVerticalSplits(cleaned)
    expect(result.split).toBe(false)
    expect(result.parts).toHaveLength(0)
    expect(result.cuts).toHaveLength(0)
  }, 60_000)

  it.skipIf(!hasPrivateFixtures)("does not split a 1st Cornet page at a cue label (Snow White Fantasy, real scan)", async () => {
    // Note set 51GBbI5eD30FSGACdKHTv, 2026-12-03: the last systems of the
    // page stand under a wide gap, and the first of them carries a rehearsal
    // letter and a cue label ("G 1st Horn": what the horn plays, printed
    // small). The label read as a new part's header, and the lower half was
    // filed as a horn part. A second part would print the piece's heading
    // again; this label stands alone. The fixture is the cleaned page,
    // rebuilt from the two stored slices.
    if (!existsSync(snowWhiteCornet)) return
    const cleaned = readFileSync(snowWhiteCornet)

    const result = await detectVerticalSplits(cleaned)
    expect(result.split).toBe(false)
    expect(result.cuts).toHaveLength(0)
  }, 60_000)

  it("splits a synthetic two-voice page with a wide white valley", async () => {
    const w = 800
    const h = 1600
    const raw = Buffer.alloc(w * h, 250)

    const drawCluster = (startY: number) => {
      for (let sys = 0; sys < 4; sys++) {
        const y0 = startY + sys * 80
        for (let line = 0; line < 5; line++) {
          const lineY = y0 + line * 8
          for (let x = 80; x < w - 80; x++) raw[lineY * w + x] = 30
        }
      }
    }

    drawCluster(150)
    drawCluster(950)

    const png = await sharp(raw, { raw: { width: w, height: h, channels: 1 } })
      .png()
      .toBuffer()

    const result = await detectVerticalSplits(png)
    expect(result.split).toBe(true)
    expect(result.parts).toHaveLength(2)
    expect(result.cuts).toHaveLength(1)
    expect(result.cuts[0]).toBeGreaterThan(h * 0.4)
    expect(result.cuts[0]).toBeLessThan(h * 0.6)
  })
})
