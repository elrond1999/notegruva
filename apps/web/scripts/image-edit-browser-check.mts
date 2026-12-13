/**
 * Runs the browser half of "Rediger bilde" (`renderImageEdit`,
 * src/lib/image-edit-render.ts) in real Chromium, Firefox and WebKit (Safari's
 * engine), on a full-size A4 scan, and compares each result with what sharp
 * makes of the same edit on the server (`applyImageEdit`). Then it checks the
 * upload exactly as `storeImageEdit` does. No app, no login, no database.
 *
 *   cd apps/web && npx tsx scripts/image-edit-browser-check.mts [outDir]
 *
 * Writes each browser's image and sharp's beside it into `outDir` (default
 * tmp/image-edit-check) for a look by eye. Exits 1 on any mismatch.
 */
import { createServer } from "node:http"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"
import { chromium, firefox, webkit, type BrowserType } from "playwright"
import { transformWithEsbuild } from "vite"
import { editRegion, type ImageEdit } from "../src/lib/image-edit-geometry.ts"
import { checkImageEditUpload } from "../src/lib/image-edit-upload.ts"

const here = fileURLToPath(new URL(".", import.meta.url))
const outDir = process.argv[2] ?? join(here, "../tmp/image-edit-check")
await mkdir(outDir, { recursive: true })

const WIDTH = 2480
const HEIGHT = 3508

/** An A4 page at 300 dpi: gray, red block top left, blue bottom right, lines. */
async function testPage(): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
    <rect width="100%" height="100%" fill="#f4f4f4"/>
    <rect x="0" y="0" width="620" height="440" fill="#ff0000"/>
    <rect x="${WIDTH - 500}" y="${HEIGHT - 580}" width="500" height="580" fill="#0000ff"/>
    ${Array.from({ length: 40 }, (_, i) => `<rect x="150" y="${600 + i * 70}" width="${WIDTH - 300}" height="4" fill="#111"/>`).join("")}
  </svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

async function module(file: string): Promise<string> {
  const src = await readFile(join(here, "../src/lib", file), "utf8")
  return (await transformWithEsbuild(src, file, { loader: "ts", format: "esm" })).code
}

const page = await testPage()
const files: Record<string, { type: string; body: string | Buffer }> = {
  "/": {
    type: "text/html",
    body: `<!doctype html><script type="importmap">{"imports":{"@/lib/image-edit-geometry":"/geometry.js"}}</script>
      <script type="module">
        import { renderImageEdit } from "/render.js";
        const b64 = async (blob) => {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          return btoa(s);
        };
        window.run = async (edit) => {
          const img = new Image(); img.src = "/page.png"; await img.decode();
          const t0 = performance.now();
          const r = await renderImageEdit(img, edit);
          const ms = Math.round(performance.now() - t0);
          if (typeof r === "string") return { failure: r };
          return {
            ms,
            cleaned: await b64(r.cleaned),
            preview: await b64(r.preview),
            previewType: r.preview.type,
            display: await b64(r.display),
            displayType: r.display.type,
          };
        };
        window.ready = true;
      </script>`,
  },
  "/render.js": { type: "text/javascript", body: await module("image-edit-render.ts") },
  "/geometry.js": { type: "text/javascript", body: await module("image-edit-geometry.ts") },
  "/page.png": { type: "image/png", body: page },
}
const server = createServer((req, res) => {
  const f = files[req.url ?? ""]
  if (!f) return void res.writeHead(404).end()
  res.writeHead(200, { "Content-Type": f.type }).end(f.body)
})
await new Promise<void>((resolve) => server.listen(0, resolve))
const address = server.address()
const port = typeof address === "object" && address ? address.port : 0

const EDITS: { name: string; edit: ImageEdit; maxMeanDiff: number }[] = [
  { name: "turn-90", edit: { rotation: 90, crop: null }, maxMeanDiff: 0.5 },
  { name: "turn-270-crop", edit: { rotation: 270, crop: { left: 100.4, top: 50.6, width: 3000.2, height: 2200.7 } }, maxMeanDiff: 0.5 },
  { name: "crop", edit: { rotation: 0, crop: { left: 120, top: 80, width: 2200, height: 3300 } }, maxMeanDiff: 0.5 },
  { name: "turn-3.5", edit: { rotation: 3.5, crop: null }, maxMeanDiff: 4 },
  { name: "turn-358-crop", edit: { rotation: 358, crop: { left: 40, top: 60, width: 2500, height: 3480 } }, maxMeanDiff: 4 },
]

async function bySharp(edit: ImageEdit): Promise<Buffer> {
  let p = sharp(page).rotate(edit.rotation, { background: { r: 255, g: 255, b: 255, alpha: 1 } })
  if (edit.crop) p = p.extract(editRegion({ width: WIDTH, height: HEIGHT }, edit))
  return p.png().toBuffer()
}

async function rgb(png: Buffer) {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

function redCentre(p: { data: Buffer; width: number; height: number }) {
  let n = 0, sx = 0, sy = 0
  for (let y = 0; y < p.height; y += 2) {
    for (let x = 0; x < p.width; x += 2) {
      const i = (y * p.width + x) * 3
      if (p.data[i] > 200 && p.data[i + 1] < 60 && p.data[i + 2] < 60) { n++; sx += x; sy += y }
    }
  }
  return { x: sx / n, y: sy / n }
}

let failed = false
const engines: [string, BrowserType][] = [["chromium", chromium], ["firefox", firefox], ["webkit", webkit]]
for (const [engine, type] of engines) {
  let browser
  try {
    browser = await type.launch()
  } catch {
    console.log(`skip ${engine}: not installed (npx playwright install ${engine})`)
    continue
  }
  const tab = await browser.newPage()
  await tab.goto(`http://localhost:${port}/`)
  await tab.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true)
  for (const { name, edit, maxMeanDiff } of EDITS) {
    const r = await tab.evaluate((e) => (window as unknown as { run: (e: ImageEdit) => Promise<Record<string, string | number>> }).run(e), edit)
    if ("failure" in r) {
      console.log(`${engine} ${name}: FAILED to draw (${r.failure})`)
      failed = true
      continue
    }
    const cleaned = Buffer.from(String(r.cleaned), "base64")
    const preview = Buffer.from(String(r.preview), "base64")
    const display = Buffer.from(String(r.display), "base64")
    const expected = await bySharp(edit)
    await writeFile(join(outDir, `${engine}-${name}.png`), cleaned)
    await writeFile(join(outDir, `sharp-${name}.png`), expected)
    const a = await rgb(cleaned)
    const b = await rgb(expected)
    const sameSize = a.width === b.width && a.height === b.height
    let diff = Infinity
    if (sameSize) {
      let sum = 0
      for (let i = 0; i < a.data.length; i++) sum += Math.abs(a.data[i] - b.data[i])
      diff = sum / a.data.length
    }
    const ca = redCentre(a)
    const cb = redCentre(b)
    const shift = Math.hypot(ca.x - cb.x, ca.y - cb.y)
    const check = checkImageEditUpload({ source: { width: WIDTH, height: HEIGHT }, edit, cleaned, preview, display })
    const ok = sameSize && diff <= maxMeanDiff && shift < 2 && check.ok
    if (!ok) failed = true
    console.log(
      `${ok ? "ok  " : "FAIL"} ${engine.padEnd(8)} ${name.padEnd(14)} ${a.width}x${a.height} (sharp ${b.width}x${b.height})` +
        ` diff ${diff.toFixed(2)} shift ${shift.toFixed(2)}px png ${(cleaned.length / 1e6).toFixed(1)} MB` +
        ` preview ${r.previewType} display ${r.displayType} ${check.ok ? "accepted" : `REFUSED: ${check.reason}`} ${r.ms} ms`,
    )
  }
  await browser.close()
}
server.close()
console.log(`images in ${outDir}`)
process.exit(failed ? 1 : 0)
