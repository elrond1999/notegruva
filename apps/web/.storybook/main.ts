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
 *  lightbox harness's stories relies on it). */
function sheetSvg(id: string): string {
  const seed = [...id].reduce((n, c) => n + c.charCodeAt(0), 0)
  const [w, h] = id.includes("landscape") ? [240, 180] : [180, 240]
  const lines = Array.from({ length: h > w ? 6 : 4 }, (_, i) => {
    const y = 70 + i * 22 + (seed % 5)
    return `<line x1="14" y1="${y}" x2="${w - 14}" y2="${y}" stroke="#3a3a3a" stroke-width="1"/>`
  }).join("")
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 10}" height="${h * 10}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="#fbfaf7"/>
  <text x="${id.includes("nameright") ? w - 14 : 14}" y="34" text-anchor="${id.includes("nameright") ? "end" : "start"}" font-family="Georgia, serif" font-size="14" font-weight="700" fill="#1c1c1c">${id}</text>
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
      const m = req.url?.match(/^\/api\/files\/([^/?]+)\/image/)
      if (!m) return next()
      res.statusCode = 200
      res.setHeader("Content-Type", "image/svg+xml")
      res.end(sheetSvg(decodeURIComponent(m[1])))
    })
  },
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
