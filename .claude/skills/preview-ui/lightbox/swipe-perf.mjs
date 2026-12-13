// How smooth is a page turn on a tablet? Swipes the real Lightbox in the harness
// on an emulated iPad with a slowed CPU and reports, per swipe: dropped frames
// while the finger moves and while the page slides, long tasks, and how long the
// new page's big image takes to be drawn after the turn (the "blank" time).
// Start the harness with big fake scans first (from apps/web):
//
//   FAKE_SCAN=1 FAKE_SCAN_DELAY_MS=150 ./node_modules/.bin/storybook dev -c ../../.claude/skills/preview-ui/lightbox/storybook --port 61178 --exact-port --ci --no-open &
//   node ../../.claude/skills/preview-ui/lightbox/swipe-perf.mjs [--cpu 4] [--swipes 6] [--device "iPad Pro 11"] [--film <dir>]
//
// --film writes a screencast of each turn (fake sheets only) to look for a jump.
import { mkdirSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { markNotSheet } from "../../../hooks/mark-image.mjs"

const { chromium, devices } = createRequire(`${process.cwd()}/`)("playwright")
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at === -1 ? fallback : process.argv[at + 1]
}
const cpu = Number(arg("cpu", "4"))
const swipes = Number(arg("swipes", "6"))
const device = arg("device", "iPad Pro 11")
const film = arg("film", null)
const story = arg("story", "lightbox--gallery")

const browser = await chromium.launch()
const context = await browser.newContext({ ...devices[device], defaultBrowserType: undefined })
const page = await context.newPage()
const cdp = await context.newCDPSession(page)
await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const touch = (type, points) =>
  cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })

await page.goto(`http://localhost:61178/iframe.html?id=${story}&viewMode=story`)
await page.waitForSelector("[data-page-gesture-stage]")
// Let the first page and the preloads come in.
await page.waitForFunction(() => {
  const img = document.querySelector("[data-page-gesture-stage] > div > div img")
  return img?.complete && img.naturalWidth > 0
}, null, { timeout: 60000 })
await sleep(4000)

await page.evaluate(() => {
  const w = window
  w.__perf = { frames: [], long: [], marks: {} }
  const tick = (t) => {
    w.__perf.frames.push(t)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) w.__perf.long.push({ start: e.startTime, dur: e.duration })
  }).observe({ type: "longtask", buffered: false })
  // When the page on screen changes, and when its big image is drawn.
  let last = document.querySelector("#focused")?.textContent
  const watch = () => {
    const now = document.querySelector("#focused")?.textContent
    if (now !== last) {
      last = now
      w.__perf.marks.changed = performance.now()
      w.__perf.marks.drawn = undefined
    }
    const img = document.querySelector("[data-page-gesture-stage] > div > div img")
    if (w.__perf.marks.changed && !w.__perf.marks.drawn && img?.complete && img.naturalWidth > 0) {
      w.__perf.marks.drawn = performance.now()
    }
    requestAnimationFrame(watch)
  }
  requestAnimationFrame(watch)
})

const box = await page.locator("[data-page-gesture-stage]").boundingBox()
const cx = box.x + box.width / 2
const cy = box.y + box.height / 2
if (film) mkdirSync(film, { recursive: true })

const rows = []
for (let n = 0; n < swipes; n++) {
  let frames = []
  if (film) {
    cdp.removeAllListeners("Page.screencastFrame")
    cdp.on("Page.screencastFrame", async (f) => {
      frames.push(f)
      await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {})
    })
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 600, everyNthFrame: 1 })
  }
  const t0 = await page.evaluate(() => {
    window.__perf.marks = {}
    return performance.now()
  })
  // A real swipe: 250 ms, a move every 16 ms, a third of the width.
  const from = cx + box.width / 6
  const to = cx - box.width / 6
  const steps = 16
  await touch("touchStart", [[from, cy]])
  for (let i = 1; i <= steps; i++) {
    await touch("touchMove", [[from + ((to - from) * i) / steps, cy]])
    await sleep(16)
  }
  const tUp = await page.evaluate(() => performance.now())
  await touch("touchEnd", [])
  await sleep(2500)
  if (film) await cdp.send("Page.stopScreencast")
  const r = await page.evaluate(
    ([t0, tUp]) => {
      const p = window.__perf
      const gaps = (a, b) => {
        const f = p.frames.filter((t) => t >= a && t <= b)
        const g = f.slice(1).map((t, i) => t - f[i])
        return { max: Math.round(Math.max(0, ...g)), dropped: g.reduce((n, x) => n + Math.max(0, Math.round(x / 16.7) - 1), 0) }
      }
      const slideEnd = tUp + 600
      return {
        drag: gaps(t0, tUp),
        slide: gaps(tUp, slideEnd),
        long: Math.round(p.long.filter((l) => l.start >= t0).reduce((n, l) => n + l.dur, 0)),
        changedAfterUp: p.marks.changed ? Math.round(p.marks.changed - tUp) : null,
        blank: p.marks.changed && p.marks.drawn ? Math.round(p.marks.drawn - p.marks.changed) : null,
      }
    },
    [t0, tUp],
  )
  rows.push(r)
  console.log(
    `swipe ${n + 1}: drag max frame ${r.drag.max} ms (${r.drag.dropped} dropped) | slide max ${r.slide.max} ms (${r.slide.dropped} dropped) | long tasks ${r.long} ms | page changes ${r.changedAfterUp} ms after lift | big image drawn ${r.blank} ms after that`,
  )
  if (film) {
    frames.forEach((f, i) => {
      const file = `${film}/swipe${n + 1}-${String(i).padStart(3, "0")}.jpg`
      writeFileSync(file, Buffer.from(f.data, "base64"))
      markNotSheet(file, "lightbox harness screencast (fake sheets)")
    })
  }
}
const med = (k) => {
  const v = rows.map(k).filter((x) => x != null).sort((a, b) => a - b)
  return v[Math.floor(v.length / 2)]
}
console.log(
  `median: drag dropped ${med((r) => r.drag.dropped)}, slide dropped ${med((r) => r.slide.dropped)}, slide max frame ${med((r) => r.slide.max)} ms, long tasks ${med((r) => r.long)} ms, blank ${med((r) => r.blank)} ms`,
)
await browser.close()
