#!/usr/bin/env node
// Mark an image as one that shows no real sheet music, so an agent may open it.
//
// Sheet music is licensed: the staves and notes of a real page must never reach
// an AI model. `sheet-image-gate.sh` (the Read gate) therefore lets an agent
// open an image only when the file holds the mark below. A page gets the mark
// from the mask tool (.claude/skills/diagnose/mask-page.mts), which covers the
// staves first. This file is for everything that is not a page: a Storybook
// screenshot (Storybook draws fake sheets), the marketing site, an email, a
// chart, a logo.
//
// From a script that writes such an image:
//   import { markNotSheet } from "../../hooks/mark-image.mjs"
//   markNotSheet(file, "storybook screenshot")
//
// By hand, for an image some other tool wrote:
//   node .claude/hooks/mark-image.mjs --not-sheet "<what it shows>" <file> [...]
//
// Never use it on a scan, a page preview, a fixture page, a source PDF, or a
// screenshot of the real app with pages in view. Those go through the mask
// tool. The mark only says "this is safe to show": it covers nothing.
//
// The text of the mark is also in packages/core/src/mask/stamp.ts and in
// sheet-image-gate.sh. Change all three together.
import { appendFileSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

export const IMAGE_OK_MARK = "notegruva:image-ok:"

/** Add the mark to the end of the file (image and PDF readers ignore bytes
 *  after the end of the picture). Does nothing when the file already has one. */
export function markNotSheet(file, what) {
  if (readFileSync(file).includes(IMAGE_OK_MARK)) return
  const note = String(what).replace(/[^\x20-\x7e]/g, "?").slice(0, 120)
  appendFileSync(file, `\n${IMAGE_OK_MARK}not-sheet:${note}\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const at = args.indexOf("--not-sheet")
  const what = at >= 0 ? args.splice(at, 2)[1] : undefined
  if (!what || args.length === 0) {
    console.error('usage: mark-image.mjs --not-sheet "<what it shows>" <file> [...]')
    process.exit(2)
  }
  for (const file of args) {
    markNotSheet(file, what)
    console.log(`marked ${file}`)
  }
}
