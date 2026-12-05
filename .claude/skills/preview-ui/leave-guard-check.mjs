// Drives the leave-guard--guarded story (useLeaveGuard + useWakeLock) the way
// a director would: back button, link click, stay or leave, and checks the
// wake lock is taken and released. Prints PASS/FAIL per check.
//
//   cd apps/web && node ../../.claude/skills/preview-ui/leave-guard-check.mjs [storybook-url]
//
// Needs a running Storybook (default http://localhost:61123). Checks count
// prompts, not URLs. Leaving loads another document, so the fake wake lock
// counts in this process, not in the page.
import { createRequire } from "node:module"

const { chromium } = createRequire(`${process.cwd()}/`)("playwright")
const base = process.argv[2] ?? "http://localhost:61123"
const browser = await chromium.launch()
const page = await browser.newPage()
const counts = { requested: 0, released: 0 }
await page.exposeFunction("__lockEvent", (kind) => { counts[kind]++ })
await page.addInitScript(() => {
  const fake = {
    request: async () => {
      window.__lockEvent("requested")
      const s = { released: false, release: async () => { s.released = true; window.__lockEvent("released") } }
      return s
    },
  }
  Object.defineProperty(navigator, "wakeLock", { value: fake, configurable: true })
})
const lockCounts = () => ({ ...counts })

const dialogs = []
let answer = false
page.on("dialog", async (d) => {
  dialogs.push(d.message())
  answer ? await d.accept() : await d.dismiss()
})

const check = (name, ok, extra = "") => console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`)
const story = `${base}/iframe.html?id=leave-guard--guarded&viewMode=story`

await page.goto(`${base}/iframe.html?id=leave-guard--other&viewMode=story`)
await page.goto(story)
await page.getByTestId("toggle").click()
await page.waitForTimeout(300)
let locks = lockCounts()
check("wake lock taken on start", locks.requested === 1, JSON.stringify(locks))

// Back, answer "stay".
await page.goBack()
await page.waitForTimeout(400)
check("back asks", dialogs.length === 1, dialogs.join(" | "))
check("back + stay keeps the page", (await page.getByTestId("state").textContent())?.includes("Aktiv") ?? false, page.url())

// Back again, still guarded (the copy was put back).
await page.goBack()
await page.waitForTimeout(400)
check("second back asks again", dialogs.length === 2)

// Link, answer "stay".
await page.getByTestId("link").click()
await page.waitForTimeout(300)
check("link asks", dialogs.length === 3)
check("link + stay keeps the page", page.url().includes("leave-guard--guarded"), page.url())

// Stop: no prompt, wake lock released, back works normally.
await page.getByTestId("toggle").click()
await page.waitForTimeout(300)
locks = lockCounts()
check("wake lock released on stop", locks.released === 1, JSON.stringify(locks))
await page.goBack()
await page.waitForTimeout(400)
check("back after stop does not ask", dialogs.length === 3)
check("stop drops the guard's history entry", !(await page.evaluate(() => JSON.stringify(history.state))).includes("leaveGuard"))

// Back with "leave": runs onLeave and goes back.
await page.goto(story)
await page.getByTestId("toggle").click()
await page.waitForTimeout(300)
answer = true
await page.goBack()
await page.waitForTimeout(600)
check("back + leave asks once", dialogs.length === 4)
locks = lockCounts()
check("leave releases the wake lock", locks.requested === 2 && locks.released === 2, JSON.stringify(locks))
await page.goBack()
await page.waitForTimeout(400)
check("after leaving, back no longer asks", dialogs.length === 4)

await browser.close()
