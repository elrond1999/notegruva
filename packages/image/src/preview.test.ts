import { describe, it, expect } from "vitest"
import sharp from "sharp"
import { toBrowserImage } from "./preview.js"

const pixels = { create: { width: 4, height: 4, channels: 3, background: "#fff" } } as const

describe("toBrowserImage", () => {
  it("turns a TIFF into a PNG", async () => {
    const tiff = await sharp(pixels).tiff().toBuffer()
    const shown = await toBrowserImage(tiff)
    expect((await sharp(shown).metadata()).format).toBe("png")
  })

  it("returns other formats untouched", async () => {
    const jpeg = await sharp(pixels).jpeg().toBuffer()
    expect(await toBrowserImage(jpeg)).toBe(jpeg)
  })
})
