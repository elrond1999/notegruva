import { orient } from "../../orient/index.js"
import type { OrientAnalysis } from "../../orient/types.js"

export interface OrientStageInput {
  /** Path to the raw scan image. */
  filePath: string
}

export interface OrientStageOutput {
  outputBuffer: Buffer
  analysis: OrientAnalysis
}

/**
 * Orient stage: first stage — full orientation correction on raw scans.
 * Runs coarse structural analysis + PaddleOCR + skew detection.
 */
export async function executeOrientStage(
  input: OrientStageInput,
): Promise<OrientStageOutput> {
  const result = await orient(input.filePath)
  return {
    outputBuffer: result.outputBuffer,
    analysis: result.analysis,
  }
}
