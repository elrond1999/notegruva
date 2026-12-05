import fs from "node:fs/promises"
import path from "node:path"
import { splitPdf, clean, orient } from "@notegruva/core"
import { resolveInput } from "./resolve-input.js"

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".tiff", ".tif", ".bmp", ".webp"])
const SUPPORTED_EXTS = new Set([...IMAGE_EXTS, ".pdf"])

/**
 * Run orient + clean (orientation, crop, bleed erasure) on scanned PDFs/images.
 * Accepts a single file or a directory.
 */
export async function cleanCommand(
  input: string,
  outDir: string,
): Promise<void> {
  const files = await resolveInput(input, SUPPORTED_EXTS)

  if (files.length === 0) {
    console.log("No supported files found.")
    return
  }

  await fs.mkdir(outDir, { recursive: true })
  console.log(`Cleaning ${files.length} file(s) → ${outDir}\n`)

  let saved = 0
  let skipped = 0

  for (const { filePath, fileName } of files) {
    const ext = path.extname(fileName).toLowerCase()
    const stem = path.basename(fileName, path.extname(fileName))

    const pages: string[] =
      ext === ".pdf" ? await splitPdfSafe(filePath, fileName) : [filePath]

    for (let i = 0; i < pages.length; i++) {
      const label =
        ext === ".pdf"
          ? `${fileName} (page ${i + 1}/${pages.length})`
          : fileName

      try {
        const { outputBuffer: orientedBuffer, analysis: orientAnalysis } = await orient(pages[i])

        if (orientAnalysis.isBlank) {
          console.log(`[skip]  ${label} — blank`)
          skipped++
          continue
        }

        const { outputBuffer, analysis: cleanAnalysis } = await clean(orientedBuffer)

        const orientLabel = `orient=${orientAnalysis.correction}° skew=${orientAnalysis.skewDeg.toFixed(1)}°`
        const cleanLabel = `crop=${cleanAnalysis.crop.width}x${cleanAnalysis.crop.height}`

        const outName =
          ext === ".pdf"
            ? `${stem}-p${String(i + 1).padStart(2, "0")}.png`
            : `${stem}.png`
        const outPath = path.join(outDir, outName)

        await fs.writeFile(outPath, outputBuffer)
        console.log(`[clean] ${label} → ${outName}  (${orientLabel} ${cleanLabel})`)
        saved++
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error(`[error] ${label}: ${msg}`)
      }
    }

    if (ext === ".pdf" && pages.length > 0) {
      const tempDir = path.dirname(pages[0])
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  console.log(`\nDone. ${saved} cleaned, ${skipped} blank.`)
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
