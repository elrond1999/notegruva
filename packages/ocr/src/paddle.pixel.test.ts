import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createPaddleV5Service, installBoxPixelCrop } from "./paddle.js"
import { hasPrivateFixtures, privateFixtures } from "../../../test-support/private-fixtures.js"

interface Region {
  x: number
  y: number
  width: number
  height: number
}

/** Stands in for the @napi-rs/canvas Canvas: records what is read and written. */
class FakeCanvas {
  read: Region | null = null
  written: { data: unknown; x: number; y: number } | null = null
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext(): {
    getImageData(x: number, y: number, width: number, height: number): Region
    putImageData(data: unknown, x: number, y: number): void
  } {
    return {
      getImageData: (x, y, width, height) => {
        this.read = { x, y, width, height }
        return { x, y, width, height }
      },
      putImageData: (data, x, y) => {
        this.written = { data, x, y }
      },
    }
  }
}

type Crop = (source: FakeCanvas, box: Region) => FakeCanvas

describe("installBoxPixelCrop", () => {
  it("crops by copying only the box's pixels into a canvas of the box's size", () => {
    const libraryCalls: Region[] = []
    const recognitor = {
      cropRegion: (_source: FakeCanvas, box: Region) => {
        libraryCalls.push(box)
        return new FakeCanvas(box.width, box.height)
      },
    }
    expect(installBoxPixelCrop(recognitor)).toBe(true)

    const page = new FakeCanvas(3100, 4400)
    const crop = (recognitor.cropRegion as unknown as Crop)(page, { x: 120, y: 340, width: 700, height: 90 })

    expect(crop).toBeInstanceOf(FakeCanvas)
    expect([crop.width, crop.height]).toEqual([700, 90])
    expect(page.read).toEqual({ x: 120, y: 340, width: 700, height: 90 })
    expect(crop.written).toEqual({ data: { x: 120, y: 340, width: 700, height: 90 }, x: 0, y: 0 })
    expect(libraryCalls).toEqual([])
  })

  it("leaves a box with fractional edges to the library crop", () => {
    const libraryCalls: Region[] = []
    const recognitor = {
      cropRegion: (_source: FakeCanvas, box: Region) => {
        libraryCalls.push(box)
        return new FakeCanvas(1, 1)
      },
    }
    installBoxPixelCrop(recognitor)
    const page = new FakeCanvas(100, 100)
    ;(recognitor.cropRegion as unknown as Crop)(page, { x: 1.5, y: 2, width: 10, height: 5 })

    expect(libraryCalls).toEqual([{ x: 1.5, y: 2, width: 10, height: 5 }])
    expect(page.read).toBeNull()
  })

  it("reports false when the recognizer has no crop method", () => {
    expect(installBoxPixelCrop({})).toBe(false)
    expect(installBoxPixelCrop(null)).toBe(false)
  })
})

describe.skipIf(!hasPrivateFixtures)("box-pixel crop on the real PP-OCRv5 service", () => {
  const pagePath = join(privateFixtures(fileURLToPath(new URL("./fixtures", import.meta.url))), "trumpet-treble-clef.png")
  const page = hasPrivateFixtures ? readFileSync(pagePath) : Buffer.alloc(0)
  const pageBytes = (): ArrayBuffer => {
    const ab = new ArrayBuffer(page.byteLength)
    new Uint8Array(ab).set(page)
    return ab
  }

  it("the library still crops through recognitor.cropRegion (else the swap silently does nothing)", async () => {
    const svc = await createPaddleV5Service()
    expect(installBoxPixelCrop((svc as unknown as { recognitor?: unknown }).recognitor)).toBe(true)
  })

  it("reads the same lines, confidences and boxes as the library crop", async () => {
    const plain = await createPaddleV5Service()
    const swapped = await createPaddleV5Service()
    installBoxPixelCrop((swapped as unknown as { recognitor?: unknown }).recognitor)

    // noCache: the library caches results by image bytes across services.
    const before = await plain.recognize(pageBytes(), { noCache: true })
    const after = await swapped.recognize(pageBytes(), { noCache: true })

    expect(after.lines.length).toBeGreaterThan(5)
    expect(after).toEqual(before)
  })
})
