import fs from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { splitPdf, ocr, clean, orient, buildTargetPath, toPageFilingFromAnalysis } from "@notegruva/core"
import { executeAnalyzeStage } from "@notegruva/core/pipeline/stages/analyze-stage"
import type { AnalyzeFileInput } from "@notegruva/core/pipeline"
import { resolveInput } from "./resolve-input.js"

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".tiff", ".tif", ".bmp", ".webp"])
const SUPPORTED_EXTS = new Set([...IMAGE_EXTS, ".pdf"])

interface ProcessedPage {
  fileId: string
  label: string
  ocrText: string
  cleanedBuffer: Buffer
}

/**
 * Process scanned PDFs/images through the full pipeline:
 *   1. Split PDFs into individual page PNGs
 *   2. Orient each page (rotation + skew correction)
 *   3. Clean each page (crop, bleed erasure)
 *   4. OCR each page
 *   5. Analyze all pages together for unified attribution
 *   6. Copy cleaned image to output dir with metadata-driven filename
 *
 * Accepts a single file or a directory.
 */
export async function processCommand(
  input: string,
  outDir: string,
): Promise<void> {
  const files = await resolveInput(input, SUPPORTED_EXTS)

  if (files.length === 0) {
    console.log("No supported files found.")
    return
  }

  await fs.mkdir(outDir, { recursive: true })
  console.log(`Processing ${files.length} file(s) → ${outDir}\n`)

  // Pass 1: Orient, clean, and OCR each page
  const processedPages: ProcessedPage[] = []
  const tempDirs: string[] = []

  for (const { filePath, fileName } of files) {
    const ext = path.extname(fileName).toLowerCase()

    const pages: string[] =
      ext === ".pdf" ? await splitPdfSafe(filePath, fileName) : [filePath]

    if (ext === ".pdf" && pages.length > 0) {
      tempDirs.push(path.dirname(pages[0]))
    }

    for (let i = 0; i < pages.length; i++) {
      const label =
        ext === ".pdf"
          ? `${fileName} (page ${i + 1}/${pages.length})`
          : fileName
      const fileId = ext === ".pdf" ? `${fileName}:${i + 1}` : fileName

      try {
        console.log(`[split]  ${label}`)

        const { outputBuffer: orientedBuffer, analysis: orientAnalysis } = await orient(pages[i])
        const orientLabel = orientAnalysis.isBlank
          ? "blank"
          : `orient=${orientAnalysis.correction}° skew=${orientAnalysis.skewDeg.toFixed(1)}°`
        console.log(`[orient] ${orientLabel}`)

        if (orientAnalysis.isBlank) {
          console.log(`[skip]   blank page\n`)
          continue
        }

        const { outputBuffer, analysis: cleanAnalysis } = await clean(orientedBuffer)
        console.log(`[clean]  crop=${cleanAnalysis.crop.width}x${cleanAnalysis.crop.height}`)

        // OCR needs a file path — write buffer to a temp file
        const tempPath = path.join(tmpdir(), `gruva-ocr-${Date.now()}-${i}.png`)
        let raw: string
        try {
          await fs.writeFile(tempPath, outputBuffer)
          raw = await ocr(tempPath)
        } finally {
          await fs.unlink(tempPath).catch(() => {})
        }

        console.log(`[ocr]    ${raw.split("\n").slice(0, 2).join(" | ").slice(0, 80)}`)
        console.log()

        processedPages.push({
          fileId,
          label,
          ocrText: raw,
          cleanedBuffer: outputBuffer,
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error(`[error]  ${label}: ${msg}\n`)
      }
    }
  }

  if (processedPages.length === 0) {
    console.log("No pages to process.")
    return
  }

  // Pass 2: Analyze all pages together for unified attribution
  console.log(`[analyze] Analyzing ${processedPages.length} page(s) together...`)

  const analyzeInputs: AnalyzeFileInput[] = processedPages.map((p) => ({
    fileId: p.fileId,
    ocrText: p.ocrText,
    lines: [],
    pageHeight: 0,
    isDuplicate: false,
  }))

  const analysis = await executeAnalyzeStage({ files: analyzeInputs })

  const sourceLabel = analysis.source === "llm" ? "LLM" : "heuristic"
  console.log(
    `[analyze] source=${sourceLabel} confidence=${analysis.confidence.toFixed(2)}` +
      ` title="${analysis.title}"` +
      (analysis.credits.arrangers.length > 0
        ? ` arr=${analysis.credits.arrangers.join(", ")}`
        : ""),
  )
  console.log()

  // Pass 3: File each page using unified attribution
  let total = 0
  for (const page of processedPages) {
    const filing = toPageFilingFromAnalysis(analysis, page.fileId)

    const title = filing.title || "unknown-title"
    const instrument = filing.instrument || "unknown-instrument"
    console.log(
      `[file]   ${page.label} → "${title}" — ${instrument}${filing.key ? ` in ${filing.key}` : ""} voice ${filing.voice}` +
        (filing.arranger ? ` (arr. ${filing.arranger})` : ""),
    )

    const targetPath = buildTargetPath(outDir, filing, ".png")
    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    await fs.writeFile(targetPath, page.cleanedBuffer)

    const relPath = path.relative(outDir, targetPath)
    console.log(`[save]   ${relPath}\n`)
    total++
  }

  // Clean up temp dirs from PDF splitting
  for (const tempDir of tempDirs) {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }

  console.log(`Done. ${total} page(s) saved to ${outDir}`)
}

async function splitPdfSafe(
  filePath: string,
  fileName: string,
): Promise<string[]> {
  try {
    return await splitPdf(filePath)
  } catch (err) {
    console.error(`Failed to split PDF: ${fileName} — ${err}`)
    return []
  }
}
