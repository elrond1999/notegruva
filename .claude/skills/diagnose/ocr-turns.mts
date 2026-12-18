// OCR a page image at 0, 90, 270 and 180 degrees and print the lines with words.
// npx tsx .claude/skills/diagnose/ocr-turns.mts <page.png>  (needs pnpm -r build; local Paddle only, no AI)
import { readFileSync } from "node:fs"
const root = new URL("../../..", import.meta.url).pathname
const { getImageOps } = await import(root + "/packages/image/dist/index.js")
const { detectWithPaddle } = await import(root + "/packages/ocr/dist/index.js")
const page = readFileSync(process.argv[2])
const ops = getImageOps()
for (const turn of [0, 90, 270, 180]) {
  const img = turn ? await ops.rotate(page, turn) : page
  const t0 = Date.now()
  const lines = await detectWithPaddle(img)
  const t = lines.map((l: { text: string }) => l.text.trim()).filter(Boolean)
  console.log(turn, Date.now() - t0, "ms", t.length, "lines", JSON.stringify(t.filter((x: string) => /[A-Za-z]{3}/.test(x))))
}
