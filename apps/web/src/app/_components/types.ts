import type { PageImageLinks } from "@/lib/file-image"
export interface SplitJob {
  jobId: string
  fileName: string
  fileType: "image" | "pdf"
  totalPages: number
  totalBytes: number
  pagesUploaded: number
  currentPage: number
  status: "queued" | "uploading" | "splitting" | "complete" | "error"
  errorMessage?: string
  uploadProgress?: number
}

/** Aggregate byte-upload progress across the whole drop. Tracked outside the
 *  `jobs` array (which prunes finished jobs after a grace period) so the file
 *  count and byte total don't shrink as files complete mid-batch. */
export interface UploadStats {
  uploadedBytes: number
  totalBytes: number
  filesUploaded: number
  totalFiles: number
  /** True once every file's bytes have reached the server. */
  complete: boolean
}

export type PageCleanStatus = "queued" | "pending" | "cleaning" | "done" | "failed"

export type FileStageName = "clean" | "orient" | "extract"

export type PageType = "instrument" | "overview" | "score" | "cover"

export interface OcrLine {
  text: string
  height: number
  centerY: number
}

export interface MusicRegion {
  topFrac: number
  bottomFrac: number
}

export type SymbolDetectionSource = "template" | "vision" | "none"

export interface ExtractMetadata {
  ocrText: string
  lines: OcrLine[]
  pageHeight: number
  /** How clef/key symbols were detected: template matching, Vision AI, or not at all */
  symbolSource?: SymbolDetectionSource
  musicRegions?: MusicRegion[]
}

export interface ParseResultData {
  title: string
  credits: {
    composers: string[]
    lyricists: string[]
    arrangers: string[]
    recordingArtists: string[]
  }
  instruments: { name: string; voice: number; raw: string }[]
  confidence: { overall: number; title: number; credits: number; instruments: number }
  pageType: PageType | null
}

export interface InstrumentSummary {
  name: string
  key: string
  voice: number
  fileIds: string[]
  group?: string
}

/** `overview` is an instrument list, `score` a page of the full score. */
export type PageCategory = "overview" | "instrument" | "cover" | "score"
export type AssignmentSource = "auto" | "manual"

export interface AssignedInstrument {
  /** Canonical instrument name. A shared part (one sheet whose label names
   *  several instruments) has every name joined with "+", in label order:
   *  "trombone+baritone+bassoon" (`sharedPartNames` in @notegruva/parser). */
  name: string
  /** The printed label of a shared part ("Trombones / Baritone BC /
   *  Bassoon"): the voice's name where one is shown. */
  label?: string
  key: string
  voice: number
  group?: string
  /** "bass" / "treble" / "c" / "percussion" — populated by the parser when
   *  the OCR header or the template-detected page clef disambiguates between
   *  same-name parts (e.g. Baritone bass clef vs treble clef). */
  clef?: string
  /** The part of a flex set the sheet plays ("3", "super", "solo 1"), see
   *  lib/flex-parts.ts. */
  part?: string
  pageIndex?: number
}

export interface PageEntry {
  id: string
  name: string
  jobId: string
  /** Arrived after a member last opened the set (lib/new-marker.ts): shown
   *  with a "Ny" chip so new pages stand out in a set that was already reviewed. */
  isNew?: boolean
  /** Epoch ms of the file's last DB update. Used to cache-bust the served
   *  image URL after an in-place edit (crop/rotate). Absent on optimistic
   *  client entries that haven't been persisted yet. */
  updatedAt?: number
  /** Signed links to the page's images (lib/page-image-links.ts). Absent on
   *  optimistic entries and with local storage: the image route is used then. */
  images?: PageImageLinks
  cleanStatus: PageCleanStatus
  activeStage: FileStageName | null
  errorMessage?: string
  duplicateOfId?: string | null
  ignoredAt?: string | null
  /** "Trenger ny skann": when a member asked for this page to be scanned
   *  again (lib/rescan.ts). Null or absent when nobody has. */
  rescanRequestedAt?: string | null
  /** "Godkjent" on this page (lib/page-verdict.ts): a member looked at it
   *  and it is good. Null or absent when nobody has. */
  pageApprovedAt?: string | null
  /** The page as it came in is still available to look at
   *  (lib/original-scan.ts). False or absent once it expired, or if never kept. */
  hasOriginal?: boolean
  /** A failed page with neither a stored raw nor a cleaned image. */
  missingImage?: boolean
  /** Ink runs up to this edge of the scan frame (lib/scan-cut.ts). On one page
   *  only a question; see lib/scan-cut-rules.ts. Null or absent when it looks whole. */
  scanCut?: unknown
  duplicates?: PageEntry[]
  extract?: ExtractMetadata | null
  /** OCR text for the lightbox when the page list does not include full extract metadata. */
  ocrText?: string
  parseResult?: ParseResultData | null
  localPreviewUrl?: string
  fileSize?: number
  sortOrder?: number
  pageCategory?: PageCategory | null
  pageCategorySource?: AssignmentSource | null
  assignedInstrument?: AssignedInstrument | null
  assignedInstrumentSource?: AssignmentSource | null
  analysis?: {
    orientation: number
    skewDeg: number
    isBlank: boolean
    crop: { left: number; top: number; width: number; height: number }
    imageType?: "sheet" | "cover"
    /** Number of staff systems on the cleaned page; used to gauge per-voice
     *  structural completeness. Missing on pre-staff-count files. */
    staffSystemCount?: number
    /** Whether the page ends with a final barline. Missing on files that
     *  pre-date the detector. */
    hasFinalBarline?: boolean
    /** How many numbered parts a flex score or the info sheet of a flex series
     *  names (lib/flex-parts.ts). Missing on every other page. */
    flexPartCount?: number
    /** Rehearsal-mark letters detected on the cleaned page. Empty array is
     *  a positive "no letters on this page" claim; `null` means no detector
     *  could analyse the page (letters unknown). Missing on files that
     *  pre-date the detector — read that as unknown too. */
    rehearsalMarks?: Array<{
      letter: string
      xFrac: number
      yFrac: number
      confidence: number
    }> | null
    /** What the page says about its place in its part, written by the
     *  analysis (lib/page-order.ts). Missing on pages analyzed before
     *  2026-11-12. */
    pageOrder?: { page?: number; songs?: number[]; first?: boolean; bar?: number; manual?: boolean }
  }
}
