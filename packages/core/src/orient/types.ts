import type { Orientation, ImageType } from "../clean/types.js"
import type { PaddleLine } from "@notegruva/ocr"

export interface OrientSignal {
  /** Detected orientation in degrees. */
  orientation: Orientation
  /** Confidence 0..1 where 1 = very confident. */
  confidence: number
  /** Which method produced this signal. */
  method: "paddle-ocr" | "tesseract" | "structural" | "coarse"
}

export interface OrientAnalysis {
  /** Coarse orientation from structural pixel analysis (0/90/180/270). */
  coarseOrientation: Orientation
  /** Final total rotation applied (coarse + OCR refinement). */
  correction: Orientation
  /** OCR-based skew correction applied (degrees). 0 if none. */
  skewDeg: number
  /** Whether any correction was applied. */
  corrected: boolean
  /** Individual signals from each method. */
  signals: OrientSignal[]
  /** Whether the page is blank. */
  isBlank: boolean
  /** Classification of the scanned page. */
  imageType: ImageType
}

export interface OrientResult {
  /** The (possibly re-rotated) output buffer. */
  outputBuffer: Buffer
  analysis: OrientAnalysis
  /** PaddleOCR lines from the winning orientation (at OCR_WIDTH scale). */
  ocrLines: PaddleLine[]
  /** Width of the image used for OCR (for coordinate scaling). */
  ocrImageWidth: number
}
