/**
 * Tesseract OCR integration via native binary + stdin pipe.
 *
 * Pipes PNG buffers directly to `tesseract stdin stdout` — zero temp files.
 * Uses --psm 11 (sparse text) which is ideal for sheet music with
 * scattered text labels on a graphical page.
 *
 * Returns OcrLineRaw-compatible output so it can slot into the existing
 * orientation and extract pipelines without API changes.
 */

import { spawn } from "node:child_process"
import { hasTesseract } from "./which.js"
import type { OcrLineRaw, OcrProvider } from "./types.js"

/**
 * Recognize text from a PNG buffer using Tesseract.
 * Returns the raw text string.
 *
 * Throws if Tesseract is not installed.
 */
export async function recognizeWithTesseract(
  pngBuffer: Buffer,
  opts: TesseractOptions = {},
): Promise<string> {
  if (!(await hasTesseract())) {
    throw new Error("Tesseract binary not found")
  }

  return runTesseract(pngBuffer, ["-l", "eng+nor", "--psm", String(opts.pageSegMode ?? 11)], opts)
}

/** Tuning knobs shared by the Tesseract entry points. */
export interface TesseractOptions {
  /** Use one block for an isolated strip, or sparse text for a full page. */
  pageSegMode?: 6 | 11
  /**
   * Kill the tesseract child and reject after this many milliseconds. `--psm 11`
   * is pathologically slow on dense graphical pages (sheet music can take
   * minutes), so callers that use Tesseract only as a secondary signal pass a
   * tight bound and treat a timeout as "no result". Omit / 0 = no timeout.
   */
  timeoutMs?: number
}

/**
 * Detect text lines with bounding boxes from a PNG buffer using Tesseract TSV output.
 * Returns OcrLineRaw[] for compatibility with the existing pipeline.
 *
 * Throws if Tesseract is not installed.
 */
export async function detectWithTesseract(
  pngBuffer: Buffer,
  opts: TesseractOptions = {},
): Promise<OcrLineRaw[]> {
  if (!(await hasTesseract())) {
    throw new Error("Tesseract binary not found")
  }

  const tsv = await runTesseract(pngBuffer, ["-l", "eng+nor", "--psm", String(opts.pageSegMode ?? 11), "tsv"], opts)
  return parseTsvToLines(tsv)
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * Run Tesseract with stdin/stdout pipe. No temp files.
 */
function runTesseract(
  pngBuffer: Buffer,
  extraArgs: string[],
  opts: TesseractOptions = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    // Force the child single-threaded. Tesseract's OpenMP build collapses
    // under multi-process contention: on the 4-vCPU prod worker a single call
    // takes ~1.4 s, but the two concurrent calls orient fires (0° + 180°)
    // spin-wait each other past 120 s — every call burned its kill-timeout and
    // orientation shipped pages upside down. With OMP_THREAD_LIMIT=1 the same
    // concurrent pair completes in ~1.3 s total, and a single call is no
    // slower (upstream also documents the OpenMP build as often slower than
    // single-threaded). Set via env at the spawn site so it holds in every
    // environment, not just where fly.toml reaches.
    const child = spawn("tesseract", ["stdin", "stdout", ...extraArgs], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, OMP_THREAD_LIMIT: "1" },
    })

    const chunks: Buffer[] = []
    let stderr = ""
    let timedOut = false

    // Bound the run when requested: --psm 11 can spin for minutes on dense
    // graphical pages. SIGKILL the child (SIGTERM is sometimes ignored mid-pass)
    // so it stops burning CPU, and reject so the caller's catch falls back.
    const timer =
      opts.timeoutMs && opts.timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true
            child.kill("SIGKILL")
          }, opts.timeoutMs)
        : null

    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk))
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString() })

    child.on("close", (code) => {
      if (timer) clearTimeout(timer)
      if (timedOut) {
        reject(new Error(`Tesseract timed out after ${opts.timeoutMs}ms`))
        return
      }
      if (code !== 0) {
        reject(new Error(`Tesseract exited with code ${code}: ${stderr}`))
        return
      }
      resolve(Buffer.concat(chunks).toString("utf-8"))
    })

    child.on("error", (err) => {
      if (timer) clearTimeout(timer)
      reject(err)
    })

    // The child may already be gone if the timeout fired before the write; guard
    // against EPIPE so it surfaces as the timeout rejection, not an uncaught throw.
    child.stdin.on("error", () => {})
    child.stdin.write(pngBuffer)
    child.stdin.end()
  })
}

/**
 * Tesseract TSV columns:
 * level  page_num  block_num  par_num  line_num  word_num  left  top  width  height  conf  text
 */
interface TsvWord {
  blockNum: number
  lineNum: number
  left: number
  top: number
  width: number
  height: number
  confidence: number
  text: string
}

/**
 * Parse Tesseract TSV output into OcrLineRaw[].
 *
 * Groups word-level rows by block_num + line_num to reconstruct lines.
 * Computes line-level bounding boxes and mean confidence.
 */
function parseTsvToLines(tsv: string): OcrLineRaw[] {
  const rows = tsv.trim().split("\n")
  if (rows.length < 2) return [] // header only or empty

  // Skip header row
  const words: TsvWord[] = []
  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i].split("\t")
    if (cols.length < 12) continue

    const conf = parseInt(cols[10], 10)
    const text = cols[11].trim()

    // Skip empty text and low-confidence noise (-1 means no text)
    if (!text || conf < 0) continue

    words.push({
      blockNum: parseInt(cols[2], 10),
      lineNum: parseInt(cols[4], 10),
      left: parseInt(cols[6], 10),
      top: parseInt(cols[7], 10),
      width: parseInt(cols[8], 10),
      height: parseInt(cols[9], 10),
      confidence: conf / 100, // Tesseract uses 0-100, normalize to 0-1
      text,
    })
  }

  if (words.length === 0) return []

  // Group by block_num + line_num
  const lineGroups = new Map<string, TsvWord[]>()
  for (const w of words) {
    const key = `${w.blockNum}-${w.lineNum}`
    const group = lineGroups.get(key)
    if (group) {
      group.push(w)
    } else {
      lineGroups.set(key, [w])
    }
  }

  // Convert each group to an OcrLineRaw
  const lines: OcrLineRaw[] = []
  for (const group of lineGroups.values()) {
    const text = group.map((w) => w.text).join(" ")
    const mean = group.reduce((sum, w) => sum + w.confidence, 0) / group.length

    // Compute line-level bounding box from word boxes
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const w of group) {
      minX = Math.min(minX, w.left)
      minY = Math.min(minY, w.top)
      maxX = Math.max(maxX, w.left + w.width)
      maxY = Math.max(maxY, w.top + w.height)
    }

    // 4-corner polygon matching OcrLineRaw.box format
    const box: number[][] = [
      [minX, minY],   // top-left
      [maxX, minY],   // top-right
      [maxX, maxY],   // bottom-right
      [minX, maxY],   // bottom-left
    ]

    lines.push({ text, mean, box })
  }

  return lines
}

/** The Tesseract provider behind the shared `OcrProvider` contract. */
export const tesseractOcrProvider: OcrProvider = {
  name: "tesseract",
  available: hasTesseract,
  detect: detectWithTesseract,
  recognize: recognizeWithTesseract,
}
