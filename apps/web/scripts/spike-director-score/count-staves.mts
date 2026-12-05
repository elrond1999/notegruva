import { readFile } from "node:fs/promises"
import { analyzePage } from "./detect.mts"
for (const f of process.argv.slice(2)) {
  const { layout } = await analyzePage(await readFile(f))
  const st = layout.staves
  console.log(f.split("/").pop(), "staves", st.length, "pitch", st[0]?.pitch.toFixed(1), "tops", st.map((s) => s.top).join(","))
}
