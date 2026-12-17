// Provider seam for raster operations (hides sharp).
export type {
  ImageOps,
  ImageMetadata,
  RawImage,
  RgbRawImage,
  ResizeOptions,
  ExtractRegion,
  CompositeOverlay,
} from "./ops.js"
export { SharpImageOps, getImageOps, registerImageOps } from "./ops.js"

// Perceptual hashing.
export { computeDHash, hammingDistance, DHASH_THRESHOLD } from "./dhash.js"

// Preview generation.
export { generatePreview, generateDisplay, DISPLAY_WIDTH, DISPLAY_QUALITY, toBrowserImage } from "./preview.js"

// NCC template matching.
export {
  matchTemplateInROI,
  matchTemplateMultiScale,
  edgeFilter,
} from "./template-match.js"

// Pure-pixel algorithms (no sharp).
export {
  inkDensity,
  sobelEnergy,
  projectionProfile,
  variance,
  linearRegression,
  medianAbsoluteDeviation,
  textGravity,
  filterOutliersByMAD,
  rotateGray,
} from "./pixels.js"

// Photo-region detection + masking.
export { detectPhotoRegions, maskPhotoRegions } from "./detect-photos.js"
export type { PhotoRegion, PhotoDetectionResult } from "./detect-photos.js"

// Enclosed-glyph (circle/box-framed letter) candidate detection.
export { findEnclosedGlyphCandidates, eraseLineRuns, isEnclosedRegion } from "./enclosed-glyphs.js"
export type { EnclosedGlyphCandidate } from "./enclosed-glyphs.js"

// Pencil marks on a page (which copy of a page is clean).
export { PENCIL_ANALYSIS_WIDTH, measurePencil, pencilStrokePixels } from "./pencil.js"

// Staves of a part page and their length (staff width).
export { STAFF_ANALYSIS_WIDTH, detectStaves, measureStaffWidth, staffLineRow, staffWidth } from "./staves.js"
export type { Staff as DetectedStaff } from "./staves.js"
