import { expect, it } from "vitest"
import sharp from "sharp"
import { hasSoftStaffLines } from "./scan-focus.js"

it("separates blurred lines from sharp lines without flagging blank areas", async () => {
  const width = 1200, height = 1600
  const pixels = Buffer.alloc(width * height, 255)
  const image = () => sharp(pixels, { raw: { width, height, channels: 1 } })
  expect(await hasSoftStaffLines(await image().png().toBuffer())).toBe(false)
  for (let row = 200; row < 1500; row += 140) {
    for (let line = row; line < row + 50; line += 10) pixels.fill(0, line * width, (line + 2) * width)
  }
  expect(await hasSoftStaffLines(await image().png().toBuffer())).toBe(false)
  expect(await hasSoftStaffLines(await image().blur(2).png().toBuffer())).toBe(true)
})
