import path from "node:path"
import { scan, organize, splitPdf, toPageFilingFromAnalysis } from "@notegruva/core"
import { executeAnalyzeStage } from "@notegruva/core/pipeline/stages/analyze-stage"
import type { AnalyzeFileInput } from "@notegruva/core/pipeline"
import fs from "node:fs/promises"

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".tiff", ".tif", ".bmp", ".webp"])
const SUPPORTED_EXTS = new Set([...IMAGE_EXTS, ".pdf"])

interface ScannedPage {
  fileId: string
  sourcePath: string
  ocrText: string
  isPdf: boolean
}

export async function organizeCommand(
  inboxDir: string,
  libraryDir: string
): Promise<void> {
  let files: string[]
  try {
    files = await fs.readdir(inboxDir)
  } catch {
    console.error(`Inbox directory not found: ${inboxDir}`)
    return
  }

  const supported = files.filter((f) => SUPPORTED_EXTS.has(path.extname(f).toLowerCase()))

  if (supported.length === 0) {
    console.log("No images found in inbox.")
    return
  }

  console.log(`Processing ${supported.length} file(s)...\n`)

  // Pass 1: OCR all pages
  const scannedPages: ScannedPage[] = []
  const pdfTempDirs: string[] = []
  const pdfOriginals: string[] = []

  for (const file of supported) {
    const filePath = path.join(inboxDir, file)
    const ext = path.extname(file).toLowerCase()

    if (ext === ".pdf") {
      let pagePngs: string[]
      try {
        pagePngs = await splitPdf(filePath)
      } catch (err) {
        console.error(`Failed to split PDF: ${file} — ${err}`)
        continue
      }

      if (pagePngs.length > 0) {
        pdfTempDirs.push(path.dirname(pagePngs[0]))
        pdfOriginals.push(filePath)
      }

      for (let i = 0; i < pagePngs.length; i++) {
        const fileId = `${file}:${i + 1}`
        console.log(`Scanning: ${file} (page ${i + 1} of ${pagePngs.length})`)
        try {
          const raw = await scan(pagePngs[i])
          scannedPages.push({ fileId, sourcePath: pagePngs[i], ocrText: raw, isPdf: true })
        } catch (err) {
          console.error(`  Failed page ${i + 1}: ${err}`)
        }
      }
    } else {
      console.log(`Scanning: ${file}`)
      try {
        const raw = await scan(filePath)
        scannedPages.push({ fileId: file, sourcePath: filePath, ocrText: raw, isPdf: false })
      } catch (err) {
        console.error(`  Failed: ${err}`)
      }
    }
  }

  if (scannedPages.length === 0) {
    console.log("No pages scanned successfully.")
    return
  }

  // Pass 2: Analyze all pages together
  console.log(`\nAnalyzing ${scannedPages.length} page(s) together...`)

  const analyzeInputs: AnalyzeFileInput[] = scannedPages.map((p) => ({
    fileId: p.fileId,
    ocrText: p.ocrText,
    lines: [],
    pageHeight: 0,
    isDuplicate: false,
  }))

  const analysis = await executeAnalyzeStage({ files: analyzeInputs })

  const sourceLabel = analysis.source === "llm" ? "LLM" : "heuristic"
  console.log(
    `  source=${sourceLabel} confidence=${analysis.confidence.toFixed(2)}` +
      ` title="${analysis.title}"` +
      (analysis.credits.arrangers.length > 0
        ? ` arr=${analysis.credits.arrangers.join(", ")}`
        : ""),
  )
  console.log()

  // Pass 3: Organize each page using unified attribution
  for (const page of scannedPages) {
    const filing = toPageFilingFromAnalysis(analysis, page.fileId)
    const result = await organize(page.sourcePath, libraryDir, filing)
    console.log(`  ${page.fileId} -> ${path.relative(libraryDir, result.targetPath)}`)
  }

  // Clean up PDF temp dirs and originals
  for (const tempDir of pdfTempDirs) {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
  for (const pdfPath of pdfOriginals) {
    await fs.unlink(pdfPath).catch(() => {})
  }

  console.log("\nDone.")
}
