// "Rediger bilde" in the real Lightbox, through the harness in this folder:
// open the editor, turn the page a quarter, save, and check what reached the
// stubbed `storeImageEdit` (a full-size PNG of the turned page and a preview)
// and that the page shows the browser's drawing at once. Runs in Chromium and,
// when installed, WebKit (Safari's engine, which writes the preview as PNG).
// From apps/web, with the harness's Storybook running on 61178:
//
//   node ../../.claude/skills/preview-ui/lightbox/image-edit-check.mjs [--out <dir>]
import { mkdirSync } from "node:fs"
import { markNotSheet } from "../../../hooks/mark-image.mjs"
import { createRequire } from "node:module"

const pw = createRequire(`${process.cwd()}/`)("playwright")
const base = "http://localhost:61178"
const outAt = process.argv.indexOf("--out")
const out = outAt === -1 ? "../../tmp/shots" : process.argv[outAt + 1]
mkdirSync(out, { recursive: true })

let failed = false
const check = (ok, what) => {
  if (!ok) failed = true
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`)
}

for (const engine of ["chromium", "webkit"]) {
  let browser
  try {
    browser = await pw[engine].launch()
  } catch {
    console.log(`skip ${engine}: not installed`)
    continue
  }
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const errors = []
  page.on("pageerror", (e) => errors.push(e.message))
  await page.goto(`${base}/iframe.html?id=lightbox--gallery&viewMode=story`)
  await page.waitForTimeout(1500)
  await page.evaluate(() => {
    window.__edits = []
    window.addEventListener("stub-image-edit", (e) => window.__edits.push(e.detail))
  })

  await page.getByRole("button", { name: "Flere handlinger" }).first().click()
  await page.getByRole("menuitem", { name: "Rediger bilde" }).click()
  await page.getByRole("button", { name: "⟳ 90°" }).click()
  // The source image's natural size, before the turn.
  const natural = await page.evaluate(() => {
    const img = [...document.querySelectorAll("img")].find((i) => i.src.includes("inline=1"))
    return img ? { w: img.naturalWidth, h: img.naturalHeight, src: img.src } : null
  })
  check(natural?.src.includes("variant=cleaned"), `${engine}: the editor loads the cleaned image from this origin (${natural?.src})`)
  await page.screenshot({ path: `${out}/image-edit-${engine}-editor.png` })
  markNotSheet(`${out}/image-edit-${engine}-editor.png`, "storybook screenshot (fake sheets)")
  await page.getByRole("button", { name: "Lagre" }).click()
  await page.waitForFunction(() => window.__edits.length > 0, null, { timeout: 10_000 })
  const [edit] = await page.evaluate(() => window.__edits)

  check(edit.path === "browser", `${engine}: the browser made the image (path ${edit.path}${edit.fallbackReason ? `, ${edit.fallbackReason}` : ""})`)
  check(edit.edit?.rotation === 90 && edit.edit?.crop === null, `${engine}: the edit is a quarter turn, no crop`)
  check(
    edit.cleaned?.type === "image/png" && edit.cleaned.w === natural.h && edit.cleaned.h === natural.w,
    `${engine}: cleaned is a PNG of the turned size (${edit.cleaned?.w}x${edit.cleaned?.h} from ${natural.w}x${natural.h})`,
  )
  check(
    ["image/webp", "image/png"].includes(edit.preview?.type),
    `${engine}: preview is ${edit.preview?.type}, ${edit.preview?.bytes} bytes`,
  )
  await page.waitForTimeout(500)
  const shown = await page.evaluate(() => [...document.querySelectorAll("img")].some((i) => i.src.startsWith("blob:")))
  check(shown, `${engine}: the page shows the browser's drawing at once`)
  await page.screenshot({ path: `${out}/image-edit-${engine}-saved.png` })
  markNotSheet(`${out}/image-edit-${engine}-saved.png`, "storybook screenshot (fake sheets)")
  check(errors.length === 0, `${engine}: no page errors ${errors.join("; ")}`)
  await browser.close()
}
console.log(`shots in ${out}`)
process.exit(failed ? 1 : 0)
