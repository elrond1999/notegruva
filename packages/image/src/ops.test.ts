import { describe, it, expect, afterEach } from "vitest"
import sharp from "sharp"
import {
  getImageOps,
  registerImageOps,
  SharpImageOps,
  type ImageOps,
} from "./ops.js"
import { computeDHash, hammingDistance } from "./dhash.js"

afterEach(() => registerImageOps(SharpImageOps))

async function solidPng(r: number, g: number, b: number, w = 64, h = 48): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r, g, b } } })
    .png()
    .toBuffer()
}

describe("SharpImageOps", () => {
  it("reports metadata dimensions", async () => {
    const buf = await solidPng(10, 20, 30, 64, 48)
    expect(await getImageOps().metadata(buf)).toEqual({ width: 64, height: 48 })
  })

  it("returns grayscale raw pixels at the requested size", async () => {
    const buf = await solidPng(255, 255, 255)
    const { data, width, height } = await getImageOps().grayscaleRaw(buf, 8, 8)
    expect(width).toBe(8)
    expect(height).toBe(8)
    expect(data.length).toBe(64)
    expect(data[0]).toBe(255)
  })

  it("returns color raw pixels with channel count", async () => {
    const buf = await solidPng(200, 50, 50)
    const { data, channels } = await getImageOps().rgbRaw(buf, 4, 4)
    expect(channels).toBeGreaterThanOrEqual(3)
    expect(data[0]).toBe(200)
    expect(data[1]).toBe(50)
  })
})

describe("getImageOps registry", () => {
  it("can be swapped with registerImageOps", async () => {
    const calls: string[] = []
    const fake: ImageOps = {
      ...SharpImageOps,
      async metadata() {
        calls.push("metadata")
        return { width: 1, height: 1 }
      },
    }
    registerImageOps(fake)
    expect(await getImageOps().metadata(Buffer.from(""))).toEqual({ width: 1, height: 1 })
    expect(calls).toEqual(["metadata"])
  })
})

describe("dHash", () => {
  it("is identical for the same image (hamming distance 0)", async () => {
    const buf = await solidPng(120, 120, 120, 128, 96)
    const a = await computeDHash(buf)
    const b = await computeDHash(buf)
    expect(hammingDistance(a, b)).toBe(0)
  })
})
