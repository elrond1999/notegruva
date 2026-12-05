/**
 * PaddleOCR provider with PP-OCRv5 primary engine and PP-OCRv4 fallback.
 *
 * - Primary: `ppu-paddle-ocr` (PP-OCRv5, accepts Buffer, no temp files)
 * - Fallback: `@gutenye/ocr-node` (PP-OCRv4, requires file path + temp files)
 *
 * Both engines expose the same `OcrLineRaw` interface to callers.
 */

import { writeFile, unlink, mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { OcrLineRaw, OcrProvider } from "./types.js"

// ---------------------------------------------------------------------------
// Engine abstraction
// ---------------------------------------------------------------------------

interface OcrEngine {
  name: string
  /** Returns true once the engine is ready. */
  init(): Promise<boolean>
  /** Run detection on a PNG buffer. */
  detect(pngBuffer: Buffer): Promise<OcrLineRaw[]>
  /** Whether this engine accepts buffers directly (no temp files needed). */
  acceptsBuffer: boolean
}

// ---------------------------------------------------------------------------
// PP-OCRv5 engine (ppu-paddle-ocr)
// ---------------------------------------------------------------------------

// ppu-paddle-ocr defaults to the English-only PP-OCRv5 recognition model + dict,
// which has no glyph for å/æ/ø. Point at the Latin v5 variant instead so
// Norwegian sheet music text is recognized.
const LATIN_V5_RECOGNITION_URL =
  "https://media.githubusercontent.com/media/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main/recognition/multi/latin/v5/latin_PP-OCRv5_mobile_rec_infer.onnx"
const LATIN_V5_DICT_URL =
  "https://raw.githubusercontent.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main/recognition/multi/latin/v5/ppocrv5_latin_dict.txt"

interface PaddleWord {
  text: string
  confidence: number
  box: { x: number; y: number; width: number; height: number }
}

/**
 * Split a line of words into groups at significant horizontal gaps.
 * Detects column breaks where the gap between words exceeds 4x the
 * average character width — separating multi-column layouts (e.g.
 * instrument overview pages) into individual lines.
 */
function splitAtColumnGaps(words: PaddleWord[]): PaddleWord[][] {
  if (words.length <= 1) return [words]

  const sorted = [...words].sort((a, b) => a.box.x - b.box.x)

  // Estimate character width from all words
  let totalChars = 0
  let totalWidth = 0
  for (const w of sorted) {
    totalChars += w.text.length
    totalWidth += w.box.width
  }
  const avgCharWidth = totalChars > 0 ? totalWidth / totalChars : 10

  // Split at gaps wider than 4 average characters
  const threshold = avgCharWidth * 4

  const groups: PaddleWord[][] = [[sorted[0]]]
  for (let i = 1; i < sorted.length; i++) {
    const prevRight = sorted[i - 1].box.x + sorted[i - 1].box.width
    const gap = sorted[i].box.x - prevRight
    if (gap > threshold) {
      groups.push([sorted[i]])
    } else {
      groups[groups.length - 1].push(sorted[i])
    }
  }

  return groups
}

function wordsToLine(group: PaddleWord[]): OcrLineRaw {
  const text = group.map((w) => w.text).join(" ")
  const mean = group.reduce((sum, w) => sum + w.confidence, 0) / group.length

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const w of group) {
    minX = Math.min(minX, w.box.x)
    minY = Math.min(minY, w.box.y)
    maxX = Math.max(maxX, w.box.x + w.box.width)
    maxY = Math.max(maxY, w.box.y + w.box.height)
  }
  const box: number[][] = [
    [minX, minY],   // top-left
    [maxX, minY],   // top-right
    [maxX, maxY],   // bottom-right
    [minX, maxY],   // bottom-left
  ]

  return { text, mean, box }
}

// ---------------------------------------------------------------------------
// Box crops that keep no page copy
// ---------------------------------------------------------------------------

interface CropBox {
  x: number
  y: number
  width: number
  height: number
}

interface Context2d {
  getImageData(x: number, y: number, width: number, height: number): unknown
  putImageData(data: unknown, x: number, y: number): void
}

/** The @napi-rs/canvas `Canvas` the recognizer crops from, as far as we use it. */
interface PageCanvas {
  width: number
  height: number
  getContext(kind: "2d"): Context2d
}

type CanvasClass = new (width: number, height: number) => PageCanvas

type CropRegion = (source: PageCanvas, box: CropBox) => PageCanvas

/**
 * ppu-paddle-ocr decodes the page into a full-size canvas and crops each text
 * box from it with `drawImage(pageCanvas, ...)`. @napi-rs/canvas before 1.0.8
 * copied the whole source canvas on every such draw (fixed upstream in PR
 * #1325), so every small crop canvas held its own copy of the whole page (55
 * MB for a 3100x4400 scan), and V8 does not see that memory, so it stayed:
 * one full-resolution extract pass with 43 text boxes kept 2.3 GB, and
 * orient's 1600 px passes ~1.9 GB. That was most of a page's ~6 GB peak on the
 * worker (measured 2026-11-09, see the diagnose skill, "Per-page memory
 * peak"). pnpm-workspace.yaml now pins a fixed canvas, so this swap is a
 * second guard: it keeps the crop cheap if that pin is ever lost.
 *
 * This swaps the recognizer's crop for one that copies only the box's pixels
 * (getImageData / putImageData): the same crop byte for byte, and it keeps
 * nothing. Returns false (and the library crop stays) when the recognizer no
 * longer has the method, e.g. after a library upgrade.
 */
export function installBoxPixelCrop(recognitor: unknown): boolean {
  const target = recognitor as { cropRegion?: unknown } | null
  if (!target || typeof target.cropRegion !== "function") return false
  const libraryCrop = (target.cropRegion as CropRegion).bind(target)
  const boxPixelCrop: CropRegion = (source, box) => {
    // A box with fractional edges would be resampled by drawImage; leave that
    // (and anything that is not a canvas) to the library.
    const whole = [box.x, box.y, box.width, box.height].every(Number.isInteger)
    if (!whole || box.width <= 0 || box.height <= 0 || typeof source.getContext !== "function") {
      return libraryCrop(source, box)
    }
    const crop = new (source.constructor as CanvasClass)(box.width, box.height)
    const pixels = source.getContext("2d").getImageData(box.x, box.y, box.width, box.height)
    crop.getContext("2d").putImageData(pixels, 0, 0)
    return crop
  }
  target.cropRegion = boxPixelCrop
  return true
}

/**
 * A ready PP-OCRv5 service with our settings, before `installBoxPixelCrop`.
 * Exported for the tests, which compare its output with and without the crop.
 */
export async function createPaddleV5Service(): Promise<import("ppu-paddle-ocr").PaddleOcrService> {
  const { PaddleOcrService } = await import("ppu-paddle-ocr")
  const svc = new PaddleOcrService({
    processing: { engine: "canvas-native" },
    // ONNX Runtime's CPU arena keeps the largest activations it has ever
    // needed: 400-700 MB held after the first detection, for good. Without
    // it they go back after each run. Same output, same speed (measured
    // 2026-11-09, diagnose skill "Per-page memory peak").
    session: { enableCpuMemArena: false },
    detection: { maxSideLength: 1920, minimumAreaThreshold: 10 },
    model: {
      recognition: LATIN_V5_RECOGNITION_URL,
      charactersDictionary: LATIN_V5_DICT_URL,
    },
  })
  await svc.initialize()
  return svc
}

function createV5Engine(): OcrEngine {
  let service: import("ppu-paddle-ocr").PaddleOcrService | null = null
  let initFailed = false
  // Memoize the in-flight init so concurrent callers share one initialization.
  // Without this, N OCR calls racing on a cold engine each construct a separate
  // PaddleOcrService and download the model in parallel — enough to stall the
  // native canvas engine and wedge the whole pipeline.
  let initPromise: Promise<boolean> | null = null

  async function runInit(): Promise<boolean> {
    try {
      const svc = await createPaddleV5Service()
      // `recognitor` is protected in the library's types, hence the cast.
      if (!installBoxPixelCrop((svc as unknown as { recognitor?: unknown }).recognitor)) {
        console.warn("[ocr] ppu-paddle-ocr has no recognitor.cropRegion; text crops keep a page copy each (high memory)")
      }
      service = svc
      return true
    } catch (err) {
      initFailed = true
      const msg = err instanceof Error ? err.message : "Unknown error"
      console.warn(`[ocr] PP-OCRv5 init failed, will fall back to v4: ${msg}`)
      return false
    }
  }

  return {
    name: "ppu-paddle-ocr (PP-OCRv5)",
    acceptsBuffer: true,

    init() {
      if (service) return Promise.resolve(true)
      if (initFailed) return Promise.resolve(false)
      if (!initPromise) initPromise = runInit()
      return initPromise
    },

    async detect(pngBuffer: Buffer): Promise<OcrLineRaw[]> {
      if (!service) throw new Error("PP-OCRv5 not initialized")

      // Convert Node Buffer to a fresh ArrayBuffer for ppu-paddle-ocr.
      // Buffer.buffer may be SharedArrayBuffer; copy to guarantee ArrayBuffer.
      const ab = new ArrayBuffer(pngBuffer.byteLength)
      new Uint8Array(ab).set(pngBuffer)
      const result = await service.recognize(ab)

      // Map PaddleOcrResult -> OcrLineRaw[], splitting multi-column lines
      const lines: OcrLineRaw[] = []
      for (const lineWords of result.lines) {
        const groups = splitAtColumnGaps(lineWords as PaddleWord[])
        for (const group of groups) {
          lines.push(wordsToLine(group))
        }
      }
      return lines
    },
  }
}

// ---------------------------------------------------------------------------
// PP-OCRv4 engine (@gutenye/ocr-node) — fallback
// ---------------------------------------------------------------------------

function createV4Engine(): OcrEngine {
  let ocr: Awaited<ReturnType<typeof import("@gutenye/ocr-node").default.create>> | null = null
  let initFailed = false
  // Memoize the in-flight init — see the rationale on createV5Engine.
  let initPromise: Promise<boolean> | null = null

  async function runInit(): Promise<boolean> {
    try {
      const Ocr = (await import("@gutenye/ocr-node")).default
      ocr = await Ocr.create()
      return true
    } catch (err) {
      initFailed = true
      const msg = err instanceof Error ? err.message : "Unknown error"
      console.warn(`[ocr] PP-OCRv4 init failed: ${msg}`)
      return false
    }
  }

  return {
    name: "@gutenye/ocr-node (PP-OCRv4)",
    acceptsBuffer: false,

    init() {
      if (ocr) return Promise.resolve(true)
      if (initFailed) return Promise.resolve(false)
      if (!initPromise) initPromise = runInit()
      return initPromise
    },

    async detect(pngBuffer: Buffer): Promise<OcrLineRaw[]> {
      if (!ocr) throw new Error("PP-OCRv4 not initialized")

      // @gutenye/ocr-node requires a file path — write to temp file
      const tempDir = await mkdtemp(join(tmpdir(), "gruva-ocr-v4-"))
      const tempPath = join(tempDir, "page.png")
      try {
        await writeFile(tempPath, pngBuffer)
        const lines: OcrLineRaw[] = await ocr.detect(tempPath)
        return lines
      } finally {
        await unlink(tempPath).catch(() => {})
      }
    },
  }
}

// ---------------------------------------------------------------------------
// Shared engine selection
// ---------------------------------------------------------------------------

const v5 = createV5Engine()
const v4 = createV4Engine()

async function getEngine(): Promise<OcrEngine> {
  if (await v5.init()) return v5
  if (await v4.init()) return v4
  throw new Error("No OCR engine available (both PP-OCRv5 and PP-OCRv4 failed)")
}

/** Whether the current engine accepts buffers directly (no temp files). */
export async function engineAcceptsBuffer(): Promise<boolean> {
  const engine = await getEngine()
  return engine.acceptsBuffer
}

/**
 * Force PP-OCRv5 initialization so its ONNX models + dictionary land in
 * `~/.cache/ppu-paddle-ocr`. ppu-paddle-ocr fetches them from GitHub on first
 * use; the Docker build calls this so the cache is baked into the image —
 * scale-to-zero workers have no persistent disk, and a cold-booted worker
 * re-downloading models mid-ingest both starves the box (the contention that
 * made orient's tesseract pass burn its kill-timeout and ship pages upside
 * down) and risks a silent v4 fallback when the fetch fails.
 *
 * Throws when v5 specifically can't initialize: at build time a quiet v4
 * fallback would defeat the point, so the build must fail loudly instead.
 */
export async function warmPaddleOcr(): Promise<void> {
  if (!(await v5.init())) {
    throw new Error("PP-OCRv5 failed to initialize — model cache not warmed")
  }
}

// ---------------------------------------------------------------------------
// Global OCR concurrency gate
// ---------------------------------------------------------------------------

// A single extract pass fans out into 3 OCR calls (primary + two upscaled
// secondary passes).  Paired with the upload/reextract route's per-file
// `pLimit(3)`, that's up to 9 concurrent OCR subprocesses — enough to thrash
// CPU and memory on a developer machine and enough to make logs look like
// "everything is happening at once".  This gate caps the total across the
// whole process.
const OCR_CONCURRENCY = Math.max(1, Number(process.env.OCR_CONCURRENCY) || 2)

let ocrActive = 0
const ocrWaiters: Array<() => void> = []

async function acquireOcrSlot(): Promise<void> {
  if (ocrActive < OCR_CONCURRENCY) {
    ocrActive++
    return
  }
  await new Promise<void>((resolve) => ocrWaiters.push(resolve))
  ocrActive++
}

function releaseOcrSlot(): void {
  ocrActive--
  const next = ocrWaiters.shift()
  if (next) next()
}

// ---------------------------------------------------------------------------
// Public API — unchanged interface for all consumers
// ---------------------------------------------------------------------------

/** Run detection on a PNG buffer (engine select + concurrency gate). */
async function detectBuffer(input: Buffer): Promise<OcrLineRaw[]> {
  const engine = await getEngine()
  await acquireOcrSlot()
  try {
    return await engine.detect(input)
  } finally {
    releaseOcrSlot()
  }
}

/**
 * Run text detection on a PNG buffer or file path.
 * Returns OcrLineRaw[] with text, confidence, and bounding boxes.
 */
export async function detectWithPaddle(input: Buffer | string): Promise<OcrLineRaw[]> {
  if (typeof input === "string") {
    const { readFile } = await import("node:fs/promises")
    return detectBuffer(await readFile(input))
  }
  return detectBuffer(input)
}

/**
 * Run text recognition on a PNG buffer or file path.
 * Returns concatenated text string.
 */
export async function recognizeWithPaddle(input: Buffer | string): Promise<string> {
  const lines = await detectWithPaddle(input)
  return lines.map((l) => l.text).join("\n")
}

/**
 * The Paddle provider: the v5→v4 failover chain behind the shared
 * `OcrProvider` contract. `detect`/`recognize` take buffers (file-path inputs
 * go through the `detectWithPaddle` wrapper).
 */
export const paddleOcrProvider: OcrProvider = {
  name: "ppu-paddle-ocr (PP-OCRv5 → PP-OCRv4)",
  async available() {
    try {
      await getEngine()
      return true
    } catch {
      return false
    }
  },
  detect: detectBuffer,
  recognize(input) {
    return recognizeWithPaddle(input)
  },
}
