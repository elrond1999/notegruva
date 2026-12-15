import { clean } from "@notegruva/core/clean"
import type { CleanAnalysis } from "@notegruva/core/clean"
import { orient } from "@notegruva/core/orient"
import type { OrientAnalysis } from "@notegruva/core/orient"
import { generatePreview } from "@notegruva/core/preview"
import { executeExtractStage } from "@notegruva/core/pipeline/stages/extract-stage"
import type { ExtractStageOutput } from "@notegruva/core/pipeline"
import { timed } from "@notegruva/telemetry"

interface ProcessFileResult {
  cleanedBuffer: Buffer
  previewBuffer: Buffer
  cleanAnalysis: CleanAnalysis
  orientAnalysis: OrientAnalysis
  extractResult: ExtractStageOutput
}

/** Attribution for the timing events the in-memory pipeline emits. */
export interface ProcessContext {
  noteSetId?: string
  fileId?: string
  pageNumber?: number
}

/**
 * Process a raw image buffer through the full pipeline in memory:
 * orient → clean → extract → preview. No blob uploads or DB writes.
 */
export async function processFileBuffer(
  rawBuffer: Buffer,
  context: ProcessContext = {},
  foregroundHeader?: Buffer,
): Promise<ProcessFileResult> {
  // Orient first: coarse rotation + OCR refinement + skew
  const { outputBuffer: orientedBuffer, analysis: orientAnalysis } = await timed(
    { stage: "orient", ...context },
    () => orient(rawBuffer),
  )

  if (orientAnalysis.isBlank) {
    const emptyClean: CleanAnalysis = {
      crop: { left: 0, top: 0, width: 0, height: 0 },
      isBlank: true,
      bleedZones: [],
      staffSystemCount: 0,
      hasFinalBarline: false,
      rehearsalMarks: [],
    }
    return {
      cleanedBuffer: orientedBuffer,
      previewBuffer: orientedBuffer,
      cleanAnalysis: emptyClean,
      orientAnalysis,
      extractResult: { ocrText: "", lines: [], rawLines: [], pageHeight: 0, symbolSource: "none", musicRegions: [], imageHash: "0", staffWidth: null },
    }
  }

  // Clean second: crop + bleed erasure on oriented image
  const { outputBuffer: cleanedBuffer, analysis: cleanAnalysis } = await timed(
    { stage: "clean", ...context },
    () => clean(orientedBuffer, { context }),
  )

  // Extract runs fresh OCR on the cleaned image for best quality. Pass
  // through the page classification so cover-page Paddle misreads can fall
  // back to Vision OCR.
  const [previewBuffer, extractResult] = await Promise.all([
    timed({ stage: "preview", ...context }, () => generatePreview(cleanedBuffer, 600)),
    timed({ stage: "extract", ...context }, () =>
      executeExtractStage({
        cleanedBuffer, imageType: orientAnalysis.imageType, context,
        foregroundHeader: orientAnalysis.correction === 0 ? foregroundHeader : undefined,
      }),
    ),
  ])

  return {
    cleanedBuffer,
    previewBuffer,
    cleanAnalysis,
    orientAnalysis,
    extractResult,
  }
}
