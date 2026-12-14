/**
 * The copy of a page that an agent may look at: the scan with its staves
 * covered by grey blocks. Sheet music is licensed, so the staves and notes of
 * a real page must never reach an AI model, and an agent that opens an image
 * sends it to one. This is the only way to look at a page.
 *
 *   npx tsx .claude/skills/diagnose/mask-page.mts [--out <dir>] [--lines <json>] <image or URL> [...]
 *
 * Each input is a local image or an http(s) URL (`files.preview_blob_url`,
 * `raw_blob_url`, `cleaned_blob_url`). A URL is fetched into memory only:
 * the unmasked page is never written to disk. For each input it writes
 * `<out>/<name>.masked.png` (default out: the current folder) and prints one
 * line: the path, what it is, how many staves were covered and how much of
 * the page that is.
 *
 * "masked" is the scan with the staves covered. "text-only" means the page
 * could not be covered safely, so no pixel of the scan is in the file: it is
 * a drawing of the page's OCR lines. Give those with `--lines <json>`: the
 * extract result of the page (`stage_runs.result` of the extract stage, with
 * `rawLines`, `pageHeight`, `pageWidth`) or a bare array of lines. Without
 * it the drawing is empty.
 *
 * The files carry a mark. `.claude/hooks/sheet-image-gate.sh` lets Read open
 * an image only when it has one, so a page saved any other way cannot be
 * opened by mistake.
 *
 * It imports core's `dist/`: run `pnpm --filter "@notegruva/core..." build`
 * first in a fresh worktree or after changing `packages/core/src/mask`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { tmpdir } from "node:os"
import { maskSheetImage, type MaskTextLine } from "../../../packages/core/dist/mask/index.js"
import { readBlob } from "./blob-read.mts"

const args = process.argv.slice(2)
function flag(name: string): string | undefined {
  const at = args.indexOf(`--${name}`)
  if (at < 0) return undefined
  const [, value] = args.splice(at, 2)
  return value
}
// Not the current folder: run from the repo root, a masked page (named by its
// production file id) landed in the working tree and nearly got committed to
// this public repo (2026-12-14).
const outDir = flag("out") ?? path.join(tmpdir(), "notegruva-masked")
const linesFile = flag("lines")
if (args.length === 0) {
  console.error("usage: mask-page.mts [--out <dir>] [--lines <json>] <image or URL> [...]")
  process.exit(2)
}

interface LinesInput {
  lines: MaskTextLine[]
  pageWidth?: number
  pageHeight?: number
}

function readLines(file: string): LinesInput {
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"))
  if (Array.isArray(parsed)) return { lines: parsed as MaskTextLine[] }
  const result = parsed as { rawLines?: MaskTextLine[]; lines?: MaskTextLine[]; pageWidth?: number; pageHeight?: number }
  return {
    lines: result.rawLines ?? result.lines ?? [],
    pageWidth: result.pageWidth ?? undefined,
    pageHeight: result.pageHeight ?? undefined,
  }
}
const text = linesFile ? readLines(linesFile) : undefined

async function load(input: string): Promise<Buffer> {
  // A bucket address is read with the app's key (the bucket is private); a
  // missing key means the page was deleted.
  return readBlob(input)
}

mkdirSync(outDir, { recursive: true })
let failed = false
for (const input of args) {
  const name = path.basename(new URL(input, "file:///").pathname).replace(/\.[a-z0-9]+$/i, "") || "page"
  try {
    const result = await maskSheetImage(await load(input), {
      lines: text?.lines,
      linesPageWidth: text?.pageWidth,
      linesPageHeight: text?.pageHeight,
    })
    const out = path.join(outDir, `${name}.masked.png`)
    writeFileSync(out, result.png)
    const what =
      result.kind === "masked"
        ? `masked, ${result.staves} staves covered, ${(result.coveredShare * 100).toFixed(0)}% of the page`
        : `TEXT-ONLY (${result.reason})`
    console.log(`${out}  ${result.width}x${result.height}  ${what}`)
  } catch (err) {
    failed = true
    console.error(`${input}: ${err instanceof Error ? err.message : "Unknown error"}`)
  }
}
if (failed) process.exit(1)
