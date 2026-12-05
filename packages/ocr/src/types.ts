/**
 * Shared OCR provider contract. An `OcrProvider` reads text off an image; the
 * default registry exposes Paddle (primary) and Tesseract implementations, and
 * `registerOcrProvider` lets a caller or test swap in another engine.
 */

/** One recognized text line. Was `PaddleLine` before the OCR engines were generalized. */
export interface OcrLineRaw {
  text: string
  mean: number
  box?: number[][]
}

/**
 * Backwards-compatible alias for the many in-core call sites that import
 * `PaddleLine`. Prefer `OcrLineRaw` in new code.
 */
export type PaddleLine = OcrLineRaw

export interface OcrProvider {
  name: string
  /** Whether the engine can run (models initialize, binary present, …). */
  available(): Promise<boolean>
  /** Detect text lines with bounding boxes. */
  detect(input: Buffer): Promise<OcrLineRaw[]>
  /** Recognize text and return the lines joined with newlines. */
  recognize(input: Buffer): Promise<string>
}
