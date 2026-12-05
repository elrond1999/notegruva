// Screenshot the *built* marketing site, so a copy or layout change can be seen
// instead of assumed. `validate.mjs check` proves the crawler-facing invariants;
// this proves the human-facing one. Together they are the two halves of "does
// the marketing site work".
//
// Run from apps/web — that's the only workspace with playwright installed:
//
//   cd apps/web
//   node ../../.claude/skills/validate-marketing/shot.mjs --out /tmp/www
//
// Commands are flags, not scripts — add a new flag rather than a new file.
//   --dist <dir>      built site to serve   (default ../marketing/dist)
//   --page <path>     page to open          (default /)
//   --out <dir>       where PNGs land       (default ./.www-shots)
//   --section "<txt>" also shoot the <section> containing that text (repeatable)
//   --full            full-page shot instead of the first viewport
//   --width/--height  viewport px           (default 1100 x 900)
//   --port <n>        local server port     (default 4571)
//
// GOTCHA the static server exists to avoid: `file://` and a naive server that
// serves every file as octet-stream both render the page *unstyled* — Astro
// extracts `<style is:global>` into /_astro/*.css, and a browser drops a
// stylesheet served with the wrong Content-Type without any console error. The
// screenshot then looks broken when the page is fine. Hence the MIME table.
import { createRequire } from "node:module"
import { markNotSheet } from "../../hooks/mark-image.mjs"
import { createServer } from "node:http"
import { readFileSync, existsSync, mkdirSync } from "node:fs"
import { join, extname } from "node:path"

const { chromium } = createRequire(`${process.cwd()}/`)("playwright")

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i === -1 ? fallback : argv[i + 1]
}
const flagAll = (name) =>
  argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []))
const has = (name) => argv.includes(`--${name}`)

const dist = flag("dist", "../marketing/dist")
const out = flag("out", "./.www-shots")
const port = Number(flag("port", 4571))
const width = Number(flag("width", 1100))
const height = Number(flag("height", 900))

if (!existsSync(dist)) {
  console.error(`✗ no build at ${dist} — run: pnpm --filter @notegruva/marketing build`)
  process.exit(2)
}
mkdirSync(out, { recursive: true })

const MIME = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
  ".xml": "application/xml",
}

const server = createServer((req, res) => {
  let p = join(dist, decodeURI(req.url.split("?")[0]))
  if (!existsSync(p) || p.endsWith("/")) p = join(p, "index.html")
  if (!existsSync(p)) {
    res.writeHead(404).end("not found")
    return
  }
  res.writeHead(200, { "content-type": MIME[extname(p)] ?? "application/octet-stream" })
  res.end(readFileSync(p))
})
await new Promise((r) => server.listen(port, r))

const browser = await chromium.launch()
const page = await browser.newPage({
  viewport: { width, height },
  deviceScaleFactor: 2,
})
const problems = []
page.on("pageerror", (e) => problems.push(`pageerror: ${e}`))
page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`))

const path = flag("page", "/")
await page.goto(`http://localhost:${port}${path}`, { waitUntil: "networkidle" })

const shots = []
const top = join(out, "page.png")
await page.screenshot({ path: top, fullPage: has("full") })
markNotSheet(top, "marketing site screenshot")
shots.push(top)

for (const text of flagAll("section")) {
  const sec = page.locator("section", { hasText: text }).first()
  if ((await sec.count()) === 0) {
    problems.push(`no <section> containing "${text}"`)
    continue
  }
  await sec.scrollIntoViewIfNeeded()
  const file = join(out, `${text.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`)
  await sec.screenshot({ path: file })
  markNotSheet(file, "marketing site screenshot")
  shots.push(file)
}

// A styled page always pulls the self-hosted Fraunces + the extracted stylesheet.
// If it didn't, the shot is of an unstyled page — say so rather than let the
// reader mistake it for a broken design.
const styled = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
if (styled === "rgba(0, 0, 0, 0)" || styled === "rgb(255, 255, 255)") {
  problems.push(`body background is ${styled} — stylesheet likely didn't apply`)
}

await browser.close()
server.close()

for (const s of shots) console.log(`  shot ${s}`)
for (const p of problems) console.log(`  WARN ${p}`)
console.log(`\n${shots.length} screenshot(s), ${problems.length} problem(s)`)
process.exit(problems.length ? 1 : 0)
