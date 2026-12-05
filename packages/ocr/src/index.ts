// Provider contract + registry.
export type { OcrProvider, OcrLineRaw, PaddleLine } from "./types.js"
export { getOcrProvider, registerOcrProvider } from "./registry.js"

// Paddle (primary engine) + back-compatible wrappers.
export {
  detectWithPaddle,
  recognizeWithPaddle,
  engineAcceptsBuffer,
  paddleOcrProvider,
  warmPaddleOcr,
} from "./paddle.js"

// Tesseract (orientation scoring / sparse text).
export {
  detectWithTesseract,
  recognizeWithTesseract,
  tesseractOcrProvider,
} from "./tesseract.js"
export type { TesseractOptions } from "./tesseract.js"

// Reading musical symbols off the page (clefs, key signatures).
export { detectMusicalSymbols, formatDetectionTokens } from "./clef-detect.js"
export type {
  ClefDetection,
  KeySignatureDetection,
  MusicalSymbolDetection,
} from "./clef-detect.js"
