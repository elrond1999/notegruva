import { recognizeWithPaddle } from "@notegruva/ocr"
import { orient } from "../orient/index.js"
import { clean } from "../clean/index.js"

/** Run OCR on an image (no preprocessing). */
export { recognizeWithPaddle as ocr } from "@notegruva/ocr"

export { detectMusicalSymbols, formatDetectionTokens } from "@notegruva/ocr"
export type { ClefDetection, KeySignatureDetection, MusicalSymbolDetection } from "@notegruva/ocr"

/** Orient + clean + OCR in one step. */
export async function scan(imagePath: string): Promise<string> {
  const { outputBuffer: orientedBuffer } = await orient(imagePath)
  const { outputBuffer } = await clean(orientedBuffer)

  // detectWithPaddle now accepts Buffer directly — no temp files needed
  return await recognizeWithPaddle(outputBuffer)
}
