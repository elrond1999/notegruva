// A page turn in WebKit (Safari's engine), filmed. Chrome cannot show Safari's
// blank page after a swipe, WebKit on the Mac can. Swipes the harness on an
// emulated iPad with pointer events and takes screenshots as fast as it can
// from the lift on (about every 50 to 100 ms; Playwright's video can not be cut
// into frames here: its ffmpeg only encodes). Fake sheets only, marked. From apps/web, harness up with
// FAKE_SCAN=1 (see swipe-perf.mjs):
//
//   node ../../.claude/skills/preview-ui/lightbox/swipe-film-webkit.mjs --out <dir> [--swipes 3]
import { mkdirSync } from "node:fs"
import { markNotSheet } from "../../../hooks/mark-image.mjs"
import { createRequire } from "node:module"

const { webkit, devices } = createRequire(`${process.cwd()}/`)("playwright")
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at === -1 ? fallback : process.argv[at + 1]
}
const out = arg("out", "../../tmp/shots/swipe-film")
const swipes = Number(arg("swipes", "3"))
mkdirSync(out, { recursive: true })
const browser = await webkit.launch()
const { defaultBrowserType, ...ipad } = devices["iPad Pro 11"]
const context = await browser.newContext(ipad)
const page = await context.newPage()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
await page.goto(`http://localhost:61178/iframe.html?id=${arg("story", "lightbox--gallery")}&viewMode=story`)
await page.waitForSelector("[data-page-gesture-stage]")
await page.waitForFunction(() => {
  const img = document.querySelector("[data-page-gesture-stage] > div > div img")
  return img?.complete && img.naturalWidth > 0
}, null, { timeout: 60000 })
await sleep(4000)
for (let n = 0; n < swipes; n++) {
  await page.evaluate(async () => {
    const stage = document.querySelector("[data-page-gesture-stage]")
    const r = stage.getBoundingClientRect()
    const cy = r.top + r.height / 2
    const from = r.left + r.width * 0.66
    const to = r.left + r.width * 0.33
    const fire = (type, x) =>
      stage.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x, clientY: cy }))
    fire("pointerdown", from)
    for (let i = 1; i <= 16; i++) {
      await new Promise((res) => setTimeout(res, 16))
      fire("pointermove", from + ((to - from) * i) / 16)
    }
    fire("pointerup", to)
  })
  const lift = Date.now()
  for (let i = 0; Date.now() - lift < 1500; i++) {
    const file = `${out}/swipe${n + 1}-${String(i).padStart(2, "0")}-${String(Date.now() - lift).padStart(4, "0")}ms.png`
    await page.screenshot({ path: file, scale: "css" })
    markNotSheet(file, "lightbox harness in WebKit (fake sheets)")
  }
  await sleep(1500)
}
await browser.close()
console.log(`frames in ${out}: swipe<n>-<i>-<ms after lift>.png`)
