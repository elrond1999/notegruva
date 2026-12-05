import { readFile, writeFile } from "node:fs/promises"
import { analyzePage, overlay } from "./detect.mts"
for (const p of process.argv.slice(2)) {
  const buf = await readFile(p)
  const { layout } = await analyzePage(buf)
  console.log(p.split("/").pop(), layout.staves.map((s) => `${s.bars.length}${s.bars.some((b) => b.multiRest) ? "R" : ""}`).join(" "))
  await writeFile(p.replace(".png", ".overlay.png"), await overlay(buf, layout))
}
