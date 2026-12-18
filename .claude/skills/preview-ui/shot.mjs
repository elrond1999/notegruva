// Screenshot Storybook stories headlessly, so a UI change can be *seen* instead
// of assumed. Run from apps/web (that's where playwright + storybook are installed):
//
//   node ../../.claude/skills/preview-ui/shot.mjs --stories <id> [<id>...]
//
// Flags: --base <url> / --port <n> (default http://localhost:61123), --out <dir>,
//        --width/--height <px>, --dark, --serve (start+stop storybook itself),
//        --device "<Playwright device>" (touch layouts, overrides width/height),
//        --scale 1 (an ordinary screen's pixels; default 2, a Retina screen),
//        --browser webkit (Safari's engine; default chromium),
//        --act <step> [<step>...]: interactions to run in each story before
//        its screenshot, so a live story can be driven, not just looked at.
//        Steps: click:<selector> | shiftclick:<selector> | type:<text> |
//        key:<Key> | wait:<ms> | tap:<selector> | tapat:<x>,<y> (both need a
//        touch --device) | watch:<ms>:<selector> (prints every different text
//        the element shows in that time). Selectors are Playwright's (css, text=, >> nth=).
//        e.g. --act 'click:[aria-label="Velg notesett"] >> nth=0' 'shiftclick:[aria-label="Velg notesett"] >> nth=3'
//        --all: shoot every story in the index instead of --stories (for a
//        before/after diff with shot-diff.mjs).
//        --still: finish CSS animations and transitions before each shot (infinite
//        ones go back to their first frame), so two runs give the same pixels.
//        --dialogs accept|dismiss: print the text of every window.confirm / alert /
//        prompt a step opens, and answer it (default dismiss, Playwright's own).
//        --console: print the story's console.log lines (a story's callback logs
//        what it was called with, e.g. "start all").
// Every flag goes before --stories, which swallows the rest of argv.
import { spawn } from "node:child_process"
import { mkdirSync } from "node:fs"
import { markNotSheet } from "../../hooks/mark-image.mjs"
import { createRequire } from "node:module"

// The skill lives outside apps/web, but playwright is installed *in* apps/web —
// resolve it from the cwd the tool is run from rather than from this file.
// (playwright is CJS, so require it; a dynamic import yields a namespace whose
// exports hang off `default`.)
const playwright = createRequire(`${process.cwd()}/`)("playwright")
const { devices } = playwright

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i === -1 ? fallback : argv[i + 1]
}
const has = (name) => argv.includes(`--${name}`)

const storiesAt = argv.indexOf("--stories")
const stories = storiesAt === -1 ? [] : argv.slice(storiesAt + 1).filter((a) => !a.startsWith("--"))
const actAt = argv.indexOf("--act")
// A second --act would be dropped without a word, and the shot looks done.
if (actAt !== -1 && argv.indexOf("--act", actAt + 1) !== -1) {
  console.error("--act given twice: put all the steps after one --act")
  process.exit(2)
}
// Steps run from --act to the next flag, so flags may follow it.
const actsEnd = argv.findIndex((a, i) => i > actAt && a.startsWith("--"))
const acts = actAt === -1 ? [] : argv.slice(actAt + 1, actsEnd === -1 ? undefined : actsEnd)
if (stories.length === 0 && !has("all")) {
  console.error("no stories given: pass --stories <id> [<id>...] or --all")
  process.exit(2)
}

const browserName = flag("browser", "chromium")
if (!["chromium", "webkit"].includes(browserName)) {
  console.error(`unknown browser "${browserName}" (chromium or webkit)`)
  process.exit(2)
}
const port = Number(flag("port", 61123))
const base = flag("base", `http://localhost:${port}`)
const out = flag("out", "./.storybook-shots")
const width = Number(flag("width", 900))
const height = Number(flag("height", 520))
mkdirSync(out, { recursive: true })

const storyIndex = async () => {
  try {
    const r = await fetch(`${base}/index.json`)
    return r.ok ? await r.json() : null
  } catch {
    return null
  }
}

let server
if (has("serve")) {
  // A Storybook already on the port would be shot instead of a fresh one.
  if (await storyIndex()) {
    console.error(`something already answers on ${base}: kill it (lsof -ti :${port} | xargs -r kill) or drop --serve`)
    process.exit(2)
  }
  server = spawn(
    "./node_modules/.bin/storybook",
    ["dev", "--port", String(port), "--exact-port", "--ci", "--no-open"],
    { stdio: "ignore" },
  )
  for (let i = 0; i < 240 && !(await storyIndex()); i++) {
    await new Promise((r) => setTimeout(r, 500))
  }
}

const index = await storyIndex()
if (!index) {
  console.error(`no Storybook at ${base} (GET /index.json failed)`)
  server?.kill()
  process.exit(2)
}
if (has("all")) {
  stories.push(...Object.keys(index.entries).filter((id) => index.entries[id].type === "story"))
}
const missing = stories.filter((id) => !index.entries[id])
if (missing.length) {
  console.error(`not in ${base}/index.json: ${missing.join(", ")}`)
  server?.kill()
  process.exit(2)
}

const browser = await playwright[browserName].launch()
// --device: a real touch profile, so `hover: none` matches. --browser picks the
// engine, so the profile's own browser choice is dropped.
const deviceName = flag("device")
if (deviceName && !devices[deviceName]) {
  console.error(`unknown device "${deviceName}", see Playwright's devices list`)
  process.exit(2)
}
const { defaultBrowserType: _browserType, ...deviceProfile } = deviceName ? devices[deviceName] : {}
const page = await browser.newPage({
  viewport: { width, height },
  ...deviceProfile,
  deviceScaleFactor: Number(flag("scale", 2)),
  colorScheme: has("dark") ? "dark" : "light",
})
const problems = []
page.on("pageerror", (e) => problems.push(`pageerror: ${e}`))
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`))
if (has("console")) page.on("console", (m) => m.type() === "log" && console.log(`console.log: ${m.text()}`))
const dialogAnswer = flag("dialogs", "dismiss")
if (!["accept", "dismiss"].includes(dialogAnswer)) {
  console.error(`--dialogs takes accept or dismiss, not "${dialogAnswer}"`)
  process.exit(2)
}
// A confirm that blocks a click is invisible in the shot: say what it asked.
page.on("dialog", async (d) => {
  console.log(`${d.type()} (${dialogAnswer}): ${d.message().replace(/\n+/g, " / ")}`)
  await (dialogAnswer === "accept" ? d.accept() : d.dismiss())
})

for (const story of stories) {
  // iframe.html is the bare story, without Storybook's sidebar and toolbar.
  const url = `${base}/iframe.html?id=${story}&viewMode=story${has("dark") ? "&globals=theme:dark" : ""}`
  await page.goto(url, { waitUntil: "networkidle" })
  // Storybook marks <body> once the story has rendered, or failed to.
  await page.waitForFunction(() =>
    ["sb-show-main", "sb-show-errordisplay", "sb-show-nopreview"].some((c) => document.body.classList.contains(c)),
  )
  if (await page.evaluate(() => document.body.classList.contains("sb-show-errordisplay"))) {
    problems.push(`${story} threw: ${await page.locator("#error-message").innerText()}`)
  }
  for (const act of acts) {
    const colon = act.indexOf(":")
    const verb = act.slice(0, colon)
    const arg = act.slice(colon + 1)
    if (!["click", "shiftclick", "type", "key", "wait", "tap", "tapat", "watch"].includes(verb)) {
      console.error(`unknown step "${act}" (click:|shiftclick:|type:|key:|wait:|tap:|tapat:|watch:)`)
      server?.kill()
      process.exit(2)
    }
    // A step that fails (a selector that matches nothing times out) is
    // reported for this story and the shot is still taken: a throw here left
    // a --serve Storybook running on the port (seen 2026-11-20).
    try {
      if (verb === "click") await page.click(arg, { timeout: 5000 })
      else if (verb === "shiftclick") await page.click(arg, { modifiers: ["Shift"], timeout: 5000 })
      else if (verb === "type") await page.keyboard.type(arg)
      else if (verb === "key") await page.keyboard.press(arg)
      else if (verb === "tap") await page.tap(arg, { timeout: 5000 })
      else if (verb === "tapat") {
        const [x, y] = arg.split(",").map(Number)
        await page.touchscreen.tap(x, y)
      } else if (verb === "watch") {
        const cut = arg.indexOf(":")
        const seen = new Set()
        const target = page.locator(arg.slice(cut + 1)).first()
        const end = Date.now() + Number(arg.slice(0, cut))
        while (Date.now() < end) {
          seen.add((await target.innerText({ timeout: 5000 })).replace(/\s+/g, " ").trim())
          await new Promise((r) => setTimeout(r, 200))
        }
        console.log(`${story}: ${act} saw ${seen.size}: ${[...seen].join(" | ")}`)
      }
      else await new Promise((r) => setTimeout(r, Number(arg)))
    } catch (err) {
      problems.push(`${story}: step "${act}" failed: ${String(err.message).split("\n")[0]}`)
      break
    }
  }
  await page.screenshot({ path: `${out}/${story}.png`, animations: has("still") ? "disabled" : "allow" })
  // Storybook draws fake sheets (.storybook/main.ts), so the shot may be opened by an agent.
  markNotSheet(`${out}/${story}.png`, "storybook screenshot")
  console.log(`${out}/${story}.png`)
}

await browser.close()
server?.kill()
console.log(problems.length ? `PROBLEMS:\n${problems.join("\n")}` : "no page/console errors")
