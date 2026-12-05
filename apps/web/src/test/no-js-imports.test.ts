import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// `next build` cannot resolve a relative `./x.js` import to `x.ts`. `tsc` and
// vitest both accept it, so without this test the mistake passes CI and first
// fails in the Fly deploy (2026-11-02). App code imports `@/lib/x` instead.
//
// Every file under `src/` can end up in the Next bundle, also the ones
// `server.ts` loads: `lib/metrics/machine.ts` is loaded by `server.ts` and by
// the ingest worker code Next bundles. It imported "./headroom.js", and from
// 2026-11-09 every deploy failed. Only `server.ts` itself, outside `src/` and
// never bundled, keeps relative `.js` imports. A module it loads imports its
// siblings relative with no extension ("./headroom"), which tsx and Next both
// resolve.

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const srcRoot = join(webRoot, "src")

const RELATIVE_JS = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']+\.js)["']/g

function relativeJsImports(source: string): string[] {
  return [...source.matchAll(RELATIVE_JS)].map((m) => m[1])
}

function isBundledSource(path: string): boolean {
  if (!/\.tsx?$/.test(path) || path.endsWith(".d.ts")) return false
  if (/\.test\.tsx?$/.test(path) || /\.stories\.tsx?$/.test(path)) return false
  return !path.startsWith(join(srcRoot, "test"))
}

function listSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return listSources(path)
    return isBundledSource(path) ? [path] : []
  })
}

describe("apps/web imports", () => {
  it("sees the relative .js imports of server.ts", () => {
    expect(relativeJsImports(readFileSync(join(webRoot, "server.ts"), "utf8")).length).toBeGreaterThan(0)
  })

  it("has no relative .js imports under src/", () => {
    const offenders = listSources(srcRoot).flatMap((file) =>
      relativeJsImports(readFileSync(file, "utf8")).map((spec) => `${relative(webRoot, file)}: "${spec}"`),
    )
    expect(
      offenders,
      'next build cannot resolve these. Import "@/lib/x", or "./x" with no extension in a module server.ts loads.',
    ).toEqual([])
  })
})
