import type { RehearsalMark } from "../orient/rehearsal-marks.js"

export type { RehearsalMark }

export interface CropBox {
  left: number
  top: number
  width: number
  height: number
}

/** Rotation in degrees: 0, 90, 180, or 270. */
export type Orientation = 0 | 90 | 180 | 270

/** Classification of the scanned page. */
export type ImageType = "sheet" | "cover"

export interface EdgeProfiles {
  /** For each column x: topmost row y with ink. -1 if none. */
  top: Int32Array
  /** For each column x: bottommost row y with ink. -1 if none. */
  bottom: Int32Array
  /** For each row y: leftmost column x with ink. -1 if none. */
  left: Int32Array
  /** For each row y: rightmost column x with ink. -1 if none. */
  right: Int32Array
}

export interface CropResult {
  crop: CropBox
  profiles: EdgeProfiles
}

export interface BleedEdges {
  left: boolean
  right: boolean
  top: boolean
  bottom: boolean
}

/** A rectangular region to erase (paint white) at analysis scale. */
export interface BleedZone {
  /** Start of the band (row for left/right, col for top/bottom). */
  bandStart: number
  /** End of the band (exclusive). */
  bandEnd: number
  /** Start of the erase region in the scan dimension. */
  eraseStart: number
  /** End of the erase region in the scan dimension (exclusive). */
  eraseEnd: number
  /** Which edge this zone belongs to. */
  edge: "left" | "right" | "top" | "bottom"
}

export interface BleedResult {
  crop: CropBox
  bleedDetected: BleedEdges
  /** Per-band bleed zones to erase (analysis-scale, rotated frame). */
  zones: BleedZone[]
}

export interface CleanAnalysis {
  crop: CropBox
  isBlank: boolean
  /** Per-band bleed zones to erase (analysis-scale). */
  bleedZones: BleedZone[]
  /**
   * Number of staff systems detected on the cleaned page. Used by the UI to
   * gauge per-voice structural completeness (a piccolo page that crams more
   * staves onto one sheet should not be flagged as "missing pages" just
   * because the page count differs from the typical voice).
   */
  staffSystemCount: number
  /**
   * Whether the page ends with a "final barline" — the thin–thick double
   * bar publishers print at the end of a piece. A voice with at least one
   * page carrying this signal is structurally complete (the ending is in
   * the set), regardless of how many staves or pages it has.
   */
  hasFinalBarline: boolean
  /**
   * Rehearsal-mark letters (A–Z) detected on this page — single uppercase
   * letters printed inside a circle or box at the start of staff systems.
   * Every voice in a published set carries the same set of letters, so
   * letters seen on sibling voices but not on this one's pages mean those
   * pages are physically missing. Empty array is a positive "this page has
   * no letters" claim; `null` means no detector could analyse the page, so
   * downstream completeness checks must treat the page's letters as
   * UNKNOWN rather than missing — flagging unanalysed pages is how a
   * vision outage once became false missing-page warnings across a whole
   * upload. (Rows that pre-date this signal lack the field entirely; read
   * those as unknown too.)
   */
  rehearsalMarks: RehearsalMark[] | null
}

export interface CleanOptions {
  /**
   * Run rehearsal-mark detection on the cleaned page (default `true`).
   * The worker pipeline passes `false`: it detects per voice slice right
   * after the split (`processCleanedAndStore` in apps/web), and an unsplit
   * page's single slice is the same image, so detecting here as well
   * analysed every page twice. When skipped, `analysis.rehearsalMarks` is
   * `null` (not analysed) and the caller is expected to fill it in.
   */
  detectRehearsalMarks?: boolean
  /**
   * Which page this is, stamped on the timing rows the clean sub-steps
   * (rehearsal detection and its `llm.call` rows) emit, so a page's cost is
   * traceable to its note set after page moves.
   */
  context?: { noteSetId?: string; fileId?: string; pageNumber?: number }
}

export interface CleanResult {
  /** Cleaned image as a PNG buffer (original bytes if no transforms needed). */
  outputBuffer: Buffer
  analysis: CleanAnalysis
}
