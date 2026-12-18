import { describe, it, expect } from "vitest"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { detectFinalBarline } from "./final-barline.js"
import { hasFixtures, privateFixtures } from "../../../../test-support/private-fixtures.js"

const fixturesDir = privateFixtures(join(import.meta.dirname, "fixtures"))

const presentCornet = join(fixturesDir, "final-barline-present-cornet.png")
const presentPiccolo = join(fixturesDir, "final-barline-present-piccolo.png")
const presentTimpaniSparse = join(fixturesDir, "final-barline-present-timpani-sparse.png")
const absentCornet = join(fixturesDir, "final-barline-absent-cornet.png")
const absentSectionDivider = join(fixturesDir, "final-barline-absent-section-divider.png")

describe("detectFinalBarline", () => {
  it.skipIf(!hasFixtures(presentCornet))("flags a clear final barline at the end of a 2-page voice", async () => {
    const buf = await readFile(presentCornet)
    const r = await detectFinalBarline(buf)
    expect(r.hasFinalBarline).toBe(true)
    expect(r.thicknessRatio).toBeGreaterThan(3.5)
    expect(r.thickestXFraction).toBeGreaterThan(0.85)
  })

  it.skipIf(!hasFixtures(presentPiccolo))("flags the final barline on a single-page voice (piccolo)", async () => {
    // Single-page voices still have a final barline at the bottom-right —
    // the whole piece just fits on one sheet.
    const buf = await readFile(presentPiccolo)
    const r = await detectFinalBarline(buf)
    expect(r.hasFinalBarline).toBe(true)
    expect(r.thicknessRatio).toBeGreaterThan(3.5)
  })

  it.skipIf(!hasFixtures(presentTimpaniSparse))("flags the final barline on a sparse part that ends high on the page", async () => {
    // "Et lys imot mørketida" timpani: two staves of rests, the last one about
    // a third of the way down, so the ending sits above the bottom region.
    const buf = await readFile(presentTimpaniSparse)
    const r = await detectFinalBarline(buf)
    expect(r.hasFinalBarline).toBe(true)
    expect(r.thicknessRatio).toBeGreaterThan(3.5)
    expect(r.thickestXFraction).toBeGreaterThan(0.85)
  })

  it.skipIf(!hasFixtures(absentCornet))("does not flag a non-final page", async () => {
    const buf = await readFile(absentCornet)
    const r = await detectFinalBarline(buf)
    expect(r.hasFinalBarline).toBe(false)
  })

  it.skipIf(!hasFixtures(absentSectionDivider))("rejects a mid-page section divider before a time-signature change", async () => {
    // The bassoon page 0 has a thick double bar in the middle of the page
    // (before a 12/8 time-signature change). A naive thickness check would
    // call it a final barline; the position constraint keeps it out.
    const buf = await readFile(absentSectionDivider)
    const r = await detectFinalBarline(buf)
    expect(r.hasFinalBarline).toBe(false)
  })
})
