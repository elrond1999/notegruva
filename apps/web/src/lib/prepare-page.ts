import { detectVerticalSplits, trimSliceVerticalWhitespace } from "@notegruva/core/split"
import { orient } from "@notegruva/core/orient"
import type { OrientAnalysis } from "@notegruva/core/orient"
import { clean } from "@notegruva/core/clean"
import type { CleanAnalysis } from "@notegruva/core/clean"
import { timed } from "@notegruva/telemetry"

export interface PreparedSlice {
  /** Raw blob bytes for this slice — the slice's cut from the cleaned page. */
  rawBuffer: Buffer
  /** Cleaned blob bytes — same as rawBuffer for non-split, trimmed for split slices. */
  cleanedBuffer: Buffer
  /** Display name; original file name for non-split, suffixed for slices. */
  name: string
}

export interface PreparedPage {
  slices: PreparedSlice[]
  orientAnalysis: OrientAnalysis
  /** Page-level clean analysis. `rehearsalMarks` is null here: letters are
   *  detected per slice by the caller, never at page level. */
  cleanAnalysis: CleanAnalysis
}

/**
 * Run the page-level orient → clean → split pipeline and return ready-to-store
 * slices. The splitter sees a deskewed, cropped buffer (per docs/spec.md) so its
 * projection profile is most reliable. Each split slice is trimmed inward of its
 * cut line; non-split pages pass through untrimmed.
 *
 * This is the heavy per-page CPU work (sharp orient/clean + projection-profile
 * split). It runs on a *worker* claiming a single page row, not up front on the
 * web tier — so it fans out across the pool. Some publishers print two complete
 * instrument parts on one physical sheet (e.g. Flute on top, Oboe below); those
 * come back as one trimmed slice per voice, single-voice pages as one cleaned
 * page.
 *
 * Errors propagate — callers fall back to the raw page if any stage fails.
 */
export async function preparePageSlices(
  pageBuffer: Buffer,
  baseName: string,
  splitNamer: (i: number) => string,
  timingContext: { noteSetId?: string; fileId?: string; pageNumber?: number } = {},
): Promise<PreparedPage> {
  const orientResult = await timed({ stage: "orient", ...timingContext }, () =>
    orient(pageBuffer, timingContext),
  )
  // Rehearsal marks are detected per slice in processCleanedAndStore (each
  // voice needs its own letters), and an unsplit page's single slice is this
  // same image. Detecting here too ran the OCR + VLM pass twice per page, so
  // the page-level cleanAnalysis carries rehearsalMarks: null (not analysed).
  const cleanResult = await timed({ stage: "clean", ...timingContext }, () =>
    clean(orientResult.outputBuffer, { detectRehearsalMarks: false, context: timingContext }),
  )
  const cleanedPage = cleanResult.outputBuffer

  const splitResult = await timed({ stage: "split-detect", ...timingContext }, () =>
    detectVerticalSplits(cleanedPage),
  ).catch(() => ({
    split: false as const,
    parts: [],
    cuts: [],
  }))

  let slices: PreparedSlice[]
  if (splitResult.split && splitResult.parts.length > 1) {
    slices = await Promise.all(
      splitResult.parts.map(async (part, i) => ({
        rawBuffer: part.buffer,
        cleanedBuffer: await trimSliceVerticalWhitespace(part.buffer),
        name: splitNamer(i),
      })),
    )
  } else {
    slices = [{ rawBuffer: cleanedPage, cleanedBuffer: cleanedPage, name: baseName }]
  }

  return {
    slices,
    orientAnalysis: orientResult.analysis,
    cleanAnalysis: cleanResult.analysis,
  }
}
