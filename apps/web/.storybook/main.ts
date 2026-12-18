import { dirname } from "node:path"
import { fileURLToPath } from "node:url"
import type { StorybookConfig } from "@storybook/nextjs-vite"
import { mergeConfig, type Plugin } from "vite"

// pnpm keeps packages out of reach of files outside apps/web, so name the
// framework by its absolute path. The lightbox harness in
// .claude/skills/preview-ui/lightbox/ reuses this config from there.
const resolvePackage = (name: string): string =>
  dirname(fileURLToPath(import.meta.resolve(`${name}/package.json`)))

/** A fake scanned sheet: staff lines plus the file id. An id with "landscape"
 *  in it gives a sheet on its side, for layouts that follow the page's shape,
 *  and one with "nameright" prints the id in the top right corner, not the
 *  top left. The id's middle is 29 of 240 units down (`FAKE_NAME_Y` in the
 *  lightbox harness's stories relies on it). An id with "--" in it prints three
 *  texts: "Mambo--Trumpet 1--Ordrenummer 000049457" has the title centred at the
 *  top, the part top left and the order number up the left edge, for stories
 *  about tapping a line of text. */
function sheetSvg(id: string): string {
  const seed = [...id].reduce((n, c) => n + c.charCodeAt(0), 0)
  const [w, h] = id.includes("landscape") ? [240, 180] : [180, 240]
  const lines = Array.from({ length: h > w ? 6 : 4 }, (_, i) => {
    const y = 70 + i * 22 + (seed % 5)
    return `<line x1="14" y1="${y}" x2="${w - 14}" y2="${y}" stroke="#3a3a3a" stroke-width="1"/>`
  }).join("")
  const [title, part, edge] = id.split("--")
  const text = part
    ? `<text x="${w / 2}" y="22" text-anchor="middle" font-family="Georgia, serif" font-size="14" font-weight="700" fill="#1c1c1c">${title}</text>
  <text x="14" y="40" font-family="Georgia, serif" font-size="7" fill="#1c1c1c">${part}</text>
  <text transform="translate(7 ${h / 2}) rotate(-90)" text-anchor="middle" font-family="Arial, sans-serif" font-size="4" fill="#777">${edge ?? ""}</text>`
    : `<text x="${id.includes("nameright") ? w - 14 : 14}" y="34" text-anchor="${id.includes("nameright") ? "end" : "start"}" font-family="Georgia, serif" font-size="14" font-weight="700" fill="#1c1c1c">${id}</text>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 10}" height="${h * 10}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="#fbfaf7"/>
  ${text}
  ${lines}
</svg>`
}

/**
 * Stories render page thumbnails whose <img> points at the app's
 * `/api/files/<id>/image`, which Storybook has no server for. This answers
 * those URLs with a fake sheet, so thumbnail stories show pages instead of
 * broken images.
 */
const fakeFileImages: Plugin = {
  name: "storybook-fake-file-images",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url?.startsWith("/api/notesett/demo-download/download?")) {
        res.setHeader("Content-Type", "application/json")
        if (req.method === "POST") return res.end(JSON.stringify({ job: "sample" }))
        if (req.url.includes("job=")) return res.end(JSON.stringify({ status: "ready", lifetime: 900000 }))
        return res.end(JSON.stringify({
          omitted: 1,
          parts: [{ id: "a", name: "Forside", count: 1 }, { id: "b", name: "Fløyte 1", count: 2 }],
        }))
      }
      const m = req.url?.match(/^\/api\/files\/([^/?]+)\/image/)
      if (!m) return next()
      const id = decodeURIComponent(m[1])
      const variant = new URL(req.url ?? "", "http://x").searchParams.get("variant")
      const small = variant === "preview" || variant === "raw-preview"
      if (process.env.FAKE_SCAN === "1" && !small) {
        fakeScan(id, variant === "display").then(
          (png) =>
            setTimeout(() => {
              res.statusCode = 200
              res.setHeader("Content-Type", variant === "display" ? "image/webp" : "image/png")
              res.setHeader("Cache-Control", "private, max-age=86400")
              res.end(png)
            }, Number(process.env.FAKE_SCAN_DELAY_MS ?? 0)),
          next,
        )
        return
      }
      res.statusCode = 200
      res.setHeader("Content-Type", "image/svg+xml")
      res.end(sheetSvg(id))
    })
  },
}

/** `FAKE_SCAN=1`: the big image as a PNG the size of a real scan (3474 px wide,
 *  the production median on 2026-12-13, with grain so it weighs about as much),
 *  to measure how the lightbox copes on a tablet. The `display` variant is that
 *  page at 1600 px, WebP, as `generateDisplay` makes it. Previews stay small SVGs.
 *  `FAKE_SCAN_DELAY_MS` holds each answer back, like a slow network. */
const scans = new Map<string, Promise<Buffer>>()
function fakeScan(id: string, display = false): Promise<Buffer> {
  if (display) {
    const key = `display:${id}`
    let webp = scans.get(key)
    if (!webp) {
      webp = fakeScan(id).then(async (png) => {
        const { default: sharp } = await import("sharp")
        return sharp(png).resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 85 }).toBuffer()
      })
      scans.set(key, webp)
    }
    return webp
  }
  let png = scans.get(id)
  if (!png) {
    png = (async () => {
      const { default: sharp } = await import("sharp")
      const landscape = id.includes("landscape")
      const [w, h] = landscape ? [4660, 3474] : [3474, 4660]
      const sheet = await sharp(Buffer.from(sheetSvg(id))).resize(w, h).removeAlpha().raw().toBuffer()
      let seed = [...id].reduce((n, c) => n + c.charCodeAt(0), 1)
      for (let i = 0; i < sheet.length; i += 3) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff
        const grain = (seed >> 16) % 3
        sheet[i] -= grain
        sheet[i + 1] -= grain
        sheet[i + 2] -= grain
      }
      return sharp(sheet, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer()
    })()
    scans.set(id, png)
  }
  return png
}

const config: StorybookConfig = {
  framework: resolvePackage("@storybook/nextjs-vite"),
  stories: ["../src/**/*.stories.@(ts|tsx)"],
  // Logos and other files the app serves from public/.
  staticDirs: ["../public"],
  core: { disableTelemetry: true },
  viteFinal: (vite) => mergeConfig(vite, { plugins: [fakeFileImages] }),
}

export default config
