import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// The view/logic rule: a `.tsx` file is view code, a `.ts` file is logic.
// CI skips the web test suite when a PR changes only view files
// (`.github/workflows/ci.yml`, "Pick affected packages"). That is only safe
// while no test can reach a `.tsx` file, so a `.ts` file must not import one.
// `import type` is allowed: types are erased before a test runs, and the
// type check that CI runs on every web change covers them.

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const srcRoot = join(webRoot, "src")

// Group 1 is "type" for `import type … from`, group 2 is the specifier.
const IMPORT = /\b(?:import|export)\s+(type\s+)?(?:[^"';]*?\sfrom\s*)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']/g

function listLogicFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return listLogicFiles(path)
    return path.endsWith(".ts") && !path.endsWith(".d.ts") ? [path] : []
  })
}

/** The `.tsx` file a specifier points at, or null when it is not one. */
function viewTarget(fromFile: string, spec: string): string | null {
  let base: string
  if (spec.startsWith("@/")) base = join(srcRoot, spec.slice(2))
  else if (spec.startsWith(".")) base = resolve(dirname(fromFile), spec)
  else return null
  base = base.replace(/\.js$/, "")
  // A `.ts` file wins over a `.tsx` file of the same name, as in the bundler.
  if (existsSync(`${base}.ts`) || existsSync(join(base, "index.ts"))) return null
  for (const candidate of [base, `${base}.tsx`, join(base, "index.tsx")]) {
    if (candidate.endsWith(".tsx") && existsSync(candidate)) return candidate
  }
  return null
}

function viewImports(file: string): string[] {
  const offenders: string[] = []
  for (const match of readFileSync(file, "utf8").matchAll(IMPORT)) {
    const typeOnly = match[1] !== undefined
    const spec = match[2] ?? match[3]
    if (typeOnly || spec === undefined) continue
    const target = viewTarget(file, spec)
    if (target) offenders.push(`${relative(webRoot, file)} imports ${relative(webRoot, target)}`)
  }
  return offenders
}

describe("apps/web view/logic rule", () => {
  it("finds logic files to check", () => {
    expect(listLogicFiles(srcRoot).length).toBeGreaterThan(50)
  })

  it("has no .ts file that imports a value from a .tsx file", () => {
    const offenders = listLogicFiles(srcRoot).flatMap(viewImports)
    expect(
      offenders,
      "CI skips web tests for .tsx-only changes. Move the logic into a .ts file, or use `import type`.",
    ).toEqual([])
  })

  it("has no .test.tsx file", () => {
    const found = readdirSync(srcRoot, { recursive: true, encoding: "utf8" }).filter((p) => p.endsWith(".test.tsx"))
    expect(found, "CI treats every .tsx file as view code. Name a test .test.ts.").toEqual([])
  })
})
