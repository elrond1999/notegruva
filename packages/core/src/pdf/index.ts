import { execFile } from "node:child_process"
import { promisify } from "node:util"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { hasPdfimages, hasPdfinfo } from "../util/which.js"

const execFileAsync = promisify(execFile)

/**
 * Get page count from a PDF using pdfinfo.
 * Returns null if pdfinfo fails or can't parse the output.
 */
async function getPageCount(pdfPath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync("pdfinfo", [pdfPath])
    const match = stdout.match(/^Pages:\s+(\d+)/m)
    return match ? parseInt(match[1], 10) : null
  } catch {
    return null
  }
}

/**
 * Try extracting embedded raster images from a scanned PDF using pdfimages.
 * Returns sorted PNG paths if extraction produces exactly one image per page.
 * Returns null if extraction fails or doesn't match expected page count.
 */
async function tryExtractImages(
  pdfPath: string,
  outDir: string,
  expectedPages: number,
): Promise<string[] | null> {
  const prefix = path.join(outDir, "img")

  try {
    await execFileAsync("pdfimages", ["-png", pdfPath, prefix])
  } catch {
    return null
  }

  const allFiles = await fs.readdir(outDir)
  const pngs = allFiles
    .filter((f) => f.startsWith("img") && f.endsWith(".png"))
    .sort()
    .map((f) => path.join(outDir, f))

  // Scanned PDFs have exactly one image per page.
  // If the count doesn't match, this is a vector/mixed PDF — bail out.
  if (pngs.length !== expectedPages) {
    // Clean up extracted files so pdftoppm can use the same directory
    await Promise.all(pngs.map((p) => fs.unlink(p).catch(() => {})))
    return null
  }

  return pngs
}

/**
 * Render PDF pages to PNG using pdftoppm (universal fallback).
 */
async function renderPages(
  pdfPath: string,
  outDir: string,
): Promise<string[]> {
  const stem = path.parse(pdfPath).name
  const outputPrefix = path.join(outDir, stem)

  await execFileAsync("pdftoppm", ["-png", pdfPath, outputPrefix])

  const allFiles = await fs.readdir(outDir)
  return allFiles
    .filter((f) => f.startsWith(stem) && f.endsWith(".png"))
    .sort()
    .map((f) => path.join(outDir, f))
}

/**
 * Split a PDF into individual PNG images.
 *
 * Fast path: for scanned PDFs (one raster image per page), extracts
 * embedded images directly with `pdfimages` — 5-10x faster than rendering.
 *
 * Fallback: renders every page with `pdftoppm` (works for all PDF types).
 */
export async function splitPdf(
  pdfPath: string,
  outDir?: string,
): Promise<string[]> {
  const dir = outDir ?? (await fs.mkdtemp(path.join(os.tmpdir(), "gruva-pdf-")))

  // Fast path: extract embedded images from scanned PDFs
  const [hasImages, hasInfo] = await Promise.all([
    hasPdfimages(),
    hasPdfinfo(),
  ])

  if (hasImages && hasInfo) {
    const pageCount = await getPageCount(pdfPath)
    if (pageCount !== null && pageCount > 0) {
      const extracted = await tryExtractImages(pdfPath, dir, pageCount)
      if (extracted) return extracted
    }
  }

  // Fallback: render with pdftoppm
  return renderPages(pdfPath, dir)
}
