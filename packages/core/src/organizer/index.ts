import fs from "node:fs/promises"
import path from "node:path"
import type { PageFiling } from "../types.js"
import type { AnalyzeStageOutput } from "../pipeline/stages/analyze-stage.js"
import { buildTargetPath } from "./naming.js"

export { buildTargetPath } from "./naming.js"

export interface OrganizeResult {
  sourcePath: string
  targetPath: string
}

export async function organize(
  sourcePath: string,
  libraryDir: string,
  filing: PageFiling
): Promise<OrganizeResult> {
  const ext = path.extname(sourcePath) || ".png"
  const targetPath = buildTargetPath(libraryDir, filing, ext)

  await fs.mkdir(path.dirname(targetPath), { recursive: true })
  await fs.rename(sourcePath, targetPath)

  return { sourcePath, targetPath }
}

/**
 * Convert an AnalyzeStageOutput into a PageFiling for a specific file.
 * Uses note-set-level title/credits and the per-page instrument/voice/key.
 */
export function toPageFilingFromAnalysis(
  analysis: AnalyzeStageOutput,
  fileId: string,
): PageFiling {
  const page = analysis.pages.find((p) => p.fileId === fileId)
  return {
    title: analysis.title,
    arranger: analysis.credits.arrangers[0] ?? "",
    instrument: page?.instrument ?? "",
    key: page?.key ?? "",
    voice: page?.voice ?? 1,
  }
}
