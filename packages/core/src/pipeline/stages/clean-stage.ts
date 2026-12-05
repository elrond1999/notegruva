import { clean } from "../../clean/index.js"
import type { CleanAnalysis } from "../../clean/types.js"

export interface CleanStageInput {
  /** Oriented image buffer from the orient stage. */
  orientedBuffer: Buffer
}

export interface CleanStageOutput {
  outputBuffer: Buffer
  analysis: CleanAnalysis
}

/**
 * Clean stage: second stage — crop and bleed erasure on oriented images.
 * Wraps the `clean()` function as a pipeline stage.
 */
export async function executeCleanStage(
  input: CleanStageInput,
): Promise<CleanStageOutput> {
  const result = await clean(input.orientedBuffer)
  return {
    outputBuffer: result.outputBuffer,
    analysis: result.analysis,
  }
}
