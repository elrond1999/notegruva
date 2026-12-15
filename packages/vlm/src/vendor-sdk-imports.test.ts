/**
 * Sheet music is licensed: a page image never goes to an AI model vendor, and
 * a vendor gets text only (docs/spec/organizations.md, *Model vendors get
 * text, never a page*). This test keeps the code that can reach a vendor down
 * to the one file listed here, and checks that this file sends no image.
 *
 * It reads source files as text; it runs nothing. If it fails because you
 * want a new model call: a text call goes in the allow-list below, with the
 * owner's yes. A call that needs the page needs a model on our own machines
 * (`registerVlmProvider`), not a vendor.
 */
import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")

/** The files that may import a vendor SDK or name a vendor's API host. */
const MAY_CALL_A_VENDOR = ["packages/core/src/pipeline/stages/analyze-stage.ts"]

/** The packages that may depend on a vendor SDK, and on which. */
const MAY_DEPEND_ON: Record<string, string[]> = {
  "packages/core/package.json": ["@anthropic-ai/sdk"],
}

const SDK_NAME =
  /^(@anthropic-ai\/.+|@google\/genai|@google\/generative-ai|@google-cloud\/vertexai|openai|@mistralai\/.+|cohere-ai|groq-sdk|@aws-sdk\/client-bedrock.*|ollama-ai-provider|@ai-sdk\/.+)$/
const JS_IMPORT = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm
const PY_IMPORT = /^\s*(?:import|from)\s+(anthropic|openai|google\.generativeai|google\.genai|mistralai|cohere|vertexai)\b/gm
const VENDOR_HOST =
  /api\.anthropic\.com|generativelanguage\.googleapis\.com|aiplatform\.googleapis\.com|api\.openai\.com|api\.mistral\.ai|api\.cohere\.(?:ai|com)|api\.groq\.com/g

const SOURCE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|py|astro)$/
const SKIP_DIR = new Set(["node_modules", "dist", ".next", ".astro", ".turbo", "build", "coverage", "__pycache__", ".venv"])

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIR.has(name)) continue
    const full = path.join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) walk(full, out)
    else if (SOURCE.test(name)) out.push(full)
  }
  return out
}

function sourceFiles(): string[] {
  const roots = ["packages", "apps", "scripts"].map((d) => path.join(ROOT, d))
  return roots.flatMap((d) => walk(d, []))
}

function vendorUses(file: string, text: string): string[] {
  const found: string[] = []
  if (file.endsWith(".py")) {
    for (const m of text.matchAll(PY_IMPORT)) found.push(`imports ${m[1]}`)
  } else {
    for (const m of text.matchAll(JS_IMPORT)) if (SDK_NAME.test(m[1])) found.push(`imports ${m[1]}`)
  }
  for (const m of text.matchAll(VENDOR_HOST)) found.push(`names ${m[0]}`)
  return found
}

const THIS_FILE = "packages/vlm/src/vendor-sdk-imports.test.ts"

describe("code that can reach an AI model vendor", () => {
  it("is only the files in the allow-list", () => {
    const offenders: string[] = []
    const seenAllowed = new Set<string>()
    for (const file of sourceFiles()) {
      const rel = path.relative(ROOT, file)
      if (rel === THIS_FILE) continue
      const uses = vendorUses(rel, readFileSync(file, "utf8"))
      if (uses.length === 0) continue
      if (MAY_CALL_A_VENDOR.includes(rel)) seenAllowed.add(rel)
      else offenders.push(`${rel}: ${[...new Set(uses)].join(", ")}`)
    }
    expect(offenders).toEqual([])
    // An entry nothing uses any more should leave the list.
    expect([...seenAllowed].sort()).toEqual([...MAY_CALL_A_VENDOR].sort())
  })

  it("is only reachable from packages allowed to depend on a vendor SDK", () => {
    const offenders: string[] = []
    const manifests = ["package.json"]
    for (const group of ["packages", "apps"]) {
      for (const name of readdirSync(path.join(ROOT, group))) {
        const rel = path.join(group, name, "package.json")
        try {
          statSync(path.join(ROOT, rel))
          manifests.push(rel)
        } catch {
          // A folder without a manifest (apps/omr is Python).
        }
      }
    }
    for (const rel of manifests) {
      const manifest: unknown = JSON.parse(readFileSync(path.join(ROOT, rel), "utf8"))
      if (typeof manifest !== "object" || manifest === null) continue
      const allowed = MAY_DEPEND_ON[rel] ?? []
      for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
        const deps: unknown = (manifest as Record<string, unknown>)[field]
        if (typeof deps !== "object" || deps === null) continue
        for (const dep of Object.keys(deps)) {
          if (SDK_NAME.test(dep) && !allowed.includes(dep)) offenders.push(`${rel}: ${dep}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it("sends text only from the files in the allow-list", () => {
    // An image goes to a model as a content block of type "image" (or
    // "document"), base64 data or a file upload. None of that may stand in a
    // file that talks to a vendor.
    const IMAGE_PAYLOAD = /type:\s*["'](?:image|document|input_image|image_url)["']|media_type|inlineData|["']base64["']|\.files\.upload|toString\(\s*["']base64["']\s*\)/
    for (const rel of MAY_CALL_A_VENDOR) {
      const text = readFileSync(path.join(ROOT, rel), "utf8")
      expect(IMAGE_PAYLOAD.test(text), `${rel} must send text only`).toBe(false)
    }
  })
})
