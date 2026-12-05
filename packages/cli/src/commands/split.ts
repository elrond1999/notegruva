import fs from "node:fs/promises"
import { splitPdf } from "@notegruva/core"
import { resolveInput } from "./resolve-input.js"

const PDF_EXTS = new Set([".pdf"])

/**
 * Split PDFs into individual page PNGs.
 * Accepts a single PDF file or a directory of PDFs.
 */
export async function splitCommand(
  input: string,
  outDir: string,
): Promise<void> {
  const files = await resolveInput(input, PDF_EXTS)

  if (files.length === 0) {
    console.log("No PDF files found.")
    return
  }

  await fs.mkdir(outDir, { recursive: true })
  console.log(`Splitting ${files.length} PDF(s) → ${outDir}\n`)

  let total = 0

  for (const { filePath, fileName } of files) {
    try {
      const pages = await splitPdf(filePath, outDir)
      console.log(`[split] ${fileName} → ${pages.length} page(s)`)
      total += pages.length
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`[error] ${fileName}: ${msg}`)
    }
  }

  console.log(`\nDone. ${total} page(s) saved to ${outDir}`)
}
