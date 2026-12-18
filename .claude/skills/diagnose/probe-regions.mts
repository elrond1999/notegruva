/**
 * Print the music regions the extract stage finds on page images: the bands
 * (as top/bottom fractions of the page height) whose OCR lines are dropped
 * from `lines` / `ocrText`. Use it when a page's title is in `rawLines` but
 * missing from `ocrText`: a region that starts above the header lines'
 * `centerY / pageHeight` is what swallowed them.
 *
 *   npx tsx .claude/skills/diagnose/probe-regions.mts <image> [<image> ...]
 *
 * Feed it the CLEANED page (`files.cleaned_blob_url`, saved to the scratchpad
 * with blob-get.mts): that is the extract stage's input. The extract result does
 * not store `musicRegions`, so this is the only way to see them for a prod
 * page. It imports core's `dist/`, so run `pnpm --filter "@notegruva/core..." build`
 * after changing `detectMusicRegions`.
 */
import { readFileSync } from "node:fs"
import { detectMusicRegions } from "../../../packages/core/dist/pipeline/stages/extract-stage.js"

const paths = process.argv.slice(2)
if (paths.length === 0) {
  console.error("usage: probe-regions.mts <image> [<image> ...]")
  process.exit(1)
}
for (const p of paths) {
  const regions = await detectMusicRegions(readFileSync(p))
  const bands = regions.map((r) => `${r.topFrac.toFixed(3)}-${r.bottomFrac.toFixed(3)}`)
  console.log(`${p.split("/").pop()}  ${bands.join("  ") || "(no music regions)"}`)
}
