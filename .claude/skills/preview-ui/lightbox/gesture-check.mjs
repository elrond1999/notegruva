// Real touch events on the real Lightbox, through the harness in this folder.
// Proves swipes, versions, zoom, the strip and the back gesture in Chrome's phone
// emulation. iOS Safari is a separate check (see ../SKILL.md). From apps/web, with
// the harness's Storybook running on 61178:
//
//   node ../../.claude/skills/preview-ui/lightbox/gesture-check.mjs [--out <dir>]
import { mkdirSync } from "node:fs"
import { markNotSheet } from "../../../hooks/mark-image.mjs"
import { createRequire } from "node:module"

const { chromium, devices } = createRequire(`${process.cwd()}/`)("playwright")
const base = "http://localhost:61178"
const outAt = process.argv.indexOf("--out")
const out = outAt === -1 ? "../../tmp/shots" : process.argv[outAt + 1]
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const context = await browser.newContext({ ...devices["iPhone 13"], defaultBrowserType: undefined })
const page = await context.newPage()
const errors = []
page.on("pageerror", (e) => errors.push(e.message))
const cdp = await context.newCDPSession(page)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const touch = (type, points) =>
  cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })

/** One or more fingers moving from `from` to `to` over `ms`. */
async function gesture(from, to, ms = 200, steps = 12) {
  await touch("touchStart", from)
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    await touch("touchMove", from.map(([x, y], f) => [x + (to[f][0] - x) * t, y + (to[f][1] - y) * t]))
    await sleep(ms / steps)
  }
  await touch("touchEnd", [])
  await sleep(350)
}
const tap = async (x, y) => {
  await touch("touchStart", [[x, y]])
  await touch("touchEnd", [])
}
const focused = () => page.locator("#focused").innerText()
const zoom = () =>
  page.evaluate(() => {
    const el = document.querySelector("[data-page-gesture-stage] > div > div")
    return new DOMMatrix(getComputedStyle(el).transform).a
  })
const pan = () =>
  page.evaluate(() => {
    const el = document.querySelector("[data-page-gesture-stage] > div > div")
    const m = new DOMMatrix(getComputedStyle(el).transform)
    return { x: m.e, y: m.f }
  })
const open = async (story) => {
  await page.goto(`${base}/iframe.html?id=${story}&viewMode=story`)
  await page.waitForSelector("[data-page-gesture-stage]")
  await sleep(800)
}
const stage = async () => {
  const b = await page.locator("[data-page-gesture-stage]").boundingBox()
  return { ...b, cx: b.x + b.width / 2, cy: b.y + b.height / 2 }
}

let failed = 0
function check(name, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`)
  if (!ok) failed++
}

await open("lightbox--gallery")
await page.screenshot({ path: `${out}/gesture-phone.png` })
markNotSheet(`${out}/gesture-phone.png`, "storybook screenshot (fake sheets)")
let s = await stage()
const start = await focused()

// Swipes
await gesture([[s.cx + 120, s.cy]], [[s.cx - 120, s.cy]])
const afterLeft = await focused()
check("swipe left goes to the next page", afterLeft !== start, `${start} -> ${afterLeft}`)
await gesture([[s.cx - 120, s.cy]], [[s.cx + 120, s.cy]])
check("swipe right comes back", (await focused()) === start)
await gesture([[s.cx + 30, s.cy]], [[s.cx - 30, s.cy]], 800)
check("a short slow drag stays on the page", (await focused()) === start)
await gesture([[s.cx + 20, s.cy]], [[s.cx - 25, s.cy]], 50, 4)
const afterFlick = await focused()
check("a short flick turns the page", afterFlick !== start, afterFlick)

// A finger that stops before lifting has no flick left
await open("lightbox--gallery")
s = await stage()
const held = await focused()
await touch("touchStart", [[s.cx + 20, s.cy]])
for (const x of [10, 0, -10, -20]) {
  await touch("touchMove", [[s.cx + x, s.cy]])
  await sleep(10)
}
await sleep(400)
await touch("touchEnd", [])
await sleep(350)
check("a quick short drag that stops first stays on the page", (await focused()) === held)
await gesture([[s.cx + 120, s.cy]], [[s.cx - 120, s.cy]])

// Versions: only a page that has them moves up and down (trumpet has one)
await gesture([[s.cx, s.cy + 120]], [[s.cx, s.cy - 120]])
check("up/down does nothing on a page with one version", (await focused()) === afterFlick && (await page.getByText(/Versjon/).count()) === 0)

// The end of the list
await open("lightbox--set-on-page-with-versions")
s = await stage()
check("the strip shows the version count on a page with versions", (await page.getByLabel("Versjon 1 av 2", { exact: true }).count()) === 1)
await page.screenshot({ path: `${out}/gesture-phone-versions.png` })
markNotSheet(`${out}/gesture-phone-versions.png`, "storybook screenshot (fake sheets)")
await gesture([[s.cx, s.cy + 120]], [[s.cx, s.cy - 120]])
check("swipe up goes to the next version", (await page.getByLabel("Versjon 2 av 2", { exact: true }).count()) === 1)
await gesture([[s.cx, s.cy - 120]], [[s.cx, s.cy + 120]])
check("swipe down goes back", (await page.getByLabel("Versjon 1 av 2", { exact: true }).count()) === 1)
await gesture([[s.cx, s.cy - 120]], [[s.cx, s.cy + 120]])
check("swiping past the first version stays there", (await page.getByLabel("Versjon 1 av 2", { exact: true }).count()) === 1)

await open("lightbox--gallery")
s = await stage()
const here = await focused()

// The end of the list
await open("lightbox--set-from-loose-page")
s = await stage()
let last = null
for (let i = 0; i < 12 && last !== (await focused()); i++) {
  last = await focused()
  await gesture([[s.cx + 120, s.cy]], [[s.cx - 120, s.cy]])
}
check("swiping past the last page stays there", last === (await focused()), last)
const rest = await page.evaluate(() => {
  const t = getComputedStyle(document.querySelector("[data-page-gesture-stage] > div")).transform
  return t === "none" ? 0 : new DOMMatrix(t).e
})
check("and the page springs back", rest === 0, `x ${rest}`)

await open("lightbox--gallery")
s = await stage()

// Double tap
await tap(s.cx, s.cy)
await sleep(80)
await tap(s.cx, s.cy)
await sleep(350)
check("double tap zooms in", Math.abs((await zoom()) - 2.5) < 0.01, `scale ${await zoom()}`)
await page.screenshot({ path: `${out}/gesture-phone-zoomed.png` })
markNotSheet(`${out}/gesture-phone-zoomed.png`, "storybook screenshot (fake sheets)")
const before = await pan()
await gesture([[s.cx + 60, s.cy]], [[s.cx - 60, s.cy]])
const after = await pan()
check("one finger pans a zoomed page", after.x < before.x, `${before.x} -> ${after.x}`)
check("a swipe does not turn a zoomed page", (await focused()) === here)
await gesture([[s.cx + 100, s.cy]], [[s.cx - 900, s.cy]])
const edge = await pan()
const limit = (s.width * 2.5 - s.width) / 2
check("panning stops at the page's edge", Math.abs(edge.x) <= limit + 1, `x ${edge.x}, limit ${limit}`)
await tap(s.cx, s.cy)
await sleep(80)
await tap(s.cx, s.cy)
await sleep(350)
check("double tap zooms back out", (await zoom()) === 1)
check("two slow taps do not zoom", await (async () => {
  await tap(s.cx, s.cy)
  await sleep(500)
  await tap(s.cx, s.cy)
  await sleep(350)
  return (await zoom()) === 1
})())

// Pinch
await gesture([[s.cx - 40, s.cy], [s.cx + 40, s.cy]], [[s.cx - 140, s.cy], [s.cx + 140, s.cy]])
const pinched = await zoom()
check("pinch out zooms", pinched > 3 && pinched < 3.6, `scale ${pinched}`)
await gesture([[s.cx - 140, s.cy], [s.cx + 140, s.cy]], [[s.cx - 20, s.cy], [s.cx + 20, s.cy]])
check("pinch in past the whole page springs back", (await zoom()) === 1)
check("a pinch does not turn the page", (await focused()) === here)
await gesture([[s.cx + 100, s.cy + 50], [s.cx + 100, s.cy - 50]], [[s.cx - 100, s.cy + 50], [s.cx - 100, s.cy - 50]])
check("two fingers sideways do not turn the page", (await focused()) === here)
await sleep(200)
check("and leave it unzoomed", (await zoom()) === 1)
check("the app itself never zooms", await page.evaluate(() => (window.visualViewport?.scale ?? 1) === 1))

// The strip
const stripBox = await page.locator(".lightbox-strip").boundingBox()
const scrollBefore = await page.locator(".lightbox-strip").evaluate((el) => el.scrollLeft)
const stripY = stripBox.y + stripBox.height - 30
await gesture([[300, stripY]], [[80, stripY]], 300)
const scrollAfter = await page.locator(".lightbox-strip").evaluate((el) => el.scrollLeft)
check("a finger scrolls the strip", scrollAfter > scrollBefore + 30, `${scrollBefore} -> ${scrollAfter}`)
check("scrolling the strip does not change page", (await focused()) === here)
const thumbs = page.locator('.lightbox-strip button[aria-label="trumpet"]')
const thumbBox = await thumbs.boundingBox()
if (thumbBox) await tap(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2)
await sleep(600)
check("a tap on a thumbnail opens it", (await focused()) === "trumpet", await focused())
const centred = await page.locator('.lightbox-strip button[aria-label="trumpet"]').evaluate((el) => {
  const r = el.getBoundingClientRect()
  return Math.abs(r.left + r.width / 2 - window.innerWidth / 2)
})
check("the strip brings the open page to the middle", centred < 3, `${centred}px off`)

// Verdict buttons
const approve = page.getByRole("button", { name: "Godkjenn", exact: true })
const approveBox = await approve.boundingBox()
check("the verdict buttons are thumb sized", approveBox.height >= 48, `${approveBox.width}x${approveBox.height}`)
const onPage = await focused()
await tap(approveBox.x + approveBox.width / 2, approveBox.y + approveBox.height / 2)
await sleep(800)
check("a tap on Godkjenn stays on the page", (await focused()) === onPage, await focused())
check("and shows the page as approved", (await page.getByRole("button", { name: "Godkjent", exact: true }).count()) === 1)
check("no key hints on touch", (await page.locator("kbd").count()) === 0)
await page.screenshot({ path: `${out}/gesture-phone-approved.png` })
markNotSheet(`${out}/gesture-phone-approved.png`, "storybook screenshot (fake sheets)")

// Back
await open("lightbox--gallery")
const length = await page.evaluate(() => history.length)
await page.goBack({ waitUntil: "commit" }).catch(() => {})
await sleep(400)
check("the back gesture closes the lightbox and stays on the page", (await focused()) === "closed" && page.url().includes("id=lightbox--gallery"), `${await focused()}, history ${length}`)

// React's double effects (next dev) must not close the viewer, and back still must
await open("lightbox--gallery-strict")
check("the viewer stays open under strict mode", (await focused()) === "alto", await focused())
await page.goBack({ waitUntil: "commit" }).catch(() => {})
await sleep(400)
check("back closes under strict mode", (await focused()) === "closed", await focused())

// Reopened after a reload: back still closes, though an old copy sits before it
await open("lightbox--gallery")
await page.reload()
await page.waitForSelector("[data-page-gesture-stage]")
await sleep(800)
await page.goBack({ waitUntil: "commit" }).catch(() => {})
await sleep(400)
check("back closes after a reload with the viewer open", (await focused()) === "closed", await focused())

// Close button leaves no extra history entry behind
await open("lightbox--gallery")
const lukk = await page.getByRole("button", { name: "Lukk" }).boundingBox()
const entries = await page.evaluate(() => history.state)
await tap(lukk.x + lukk.width / 2, lukk.y + lukk.height / 2)
await sleep(500)
const stateAfter = await page.evaluate(() => history.state)
check("Lukk closes and drops its history entry", (await focused()) === "closed" && !(stateAfter && "lightboxOpen" in stateAfter), JSON.stringify({ entries, stateAfter }))

check("no page errors", errors.length === 0, errors.join("; "))
await browser.close()
console.log(failed ? `\n${failed} failed` : "\nall ok")
process.exit(failed ? 1 : 0)
