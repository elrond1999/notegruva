import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// docs/use-cases.md, UC-6b: a page of a set can be moved from its lightbox
// menu ("Flytt til annet notesett…" and "Flytt til usorterte"), wherever it
// was opened from. Each item shows only when the host passes its prop, and on
// 2026-11-17 the cover and the overview lightboxes passed neither: the owner
// opened a stray cover full size and had no way to move it. This test fails
// when a lightbox on the set's page, or the detail page's use of its host,
// leaves one out.

const MOVE_PROPS = ["onMovePage", "onMovePageToStaging"]
const missingProps = (tag: string): string[] =>
  MOVE_PROPS.filter((prop) => !new RegExp(`\\b${prop}=`).test(tag))

const componentsDir = join(
  resolve(dirname(fileURLToPath(import.meta.url)), ".."),
  "app/notesett/[id]/_components",
)

/** The text of every `<Name …>` opening tag in `source`, up to its `>` or
 *  `/>`. Props sit in braces, so a `>` inside braces is skipped. */
function openingTags(source: string, name: string): string[] {
  const tags: string[] = []
  const start = new RegExp(`<${name}\\b`, "g")
  for (const match of source.matchAll(start)) {
    let depth = 0
    let i = match.index + match[0].length
    for (; i < source.length; i++) {
      const ch = source[i]
      if (ch === "{") depth++
      else if (ch === "}") depth--
      else if (ch === ">" && depth === 0) break
    }
    tags.push(source.slice(match.index, i + 1))
  }
  return tags
}

const views = readdirSync(componentsDir)
  .filter((f) => f.endsWith(".tsx") && !f.endsWith(".stories.tsx"))
  .map((f) => ({ file: f, source: readFileSync(join(componentsDir, f), "utf8") }))

const hosts = views.filter((v) => openingTags(v.source, "Lightbox").length > 0)

describe("lightbox move item on the set's page", () => {
  it("finds the lightbox hosts (cover, overview, voice table, gallery)", () => {
    expect(hosts.map((h) => h.file).sort()).toEqual(
      expect.arrayContaining([
        "category-view.tsx",
        "file-gallery.tsx",
        "note-set-panel.tsx",
        "voice-validation-banner.tsx",
      ]),
    )
  })

  it("passes both move handlers to every Lightbox", () => {
    const missing = hosts.flatMap((h) =>
      openingTags(h.source, "Lightbox").flatMap((tag) =>
        missingProps(tag).map((prop) => `${h.file}: ${prop}`),
      ),
    )
    expect(missing, "These lightboxes lack a move item").toEqual([])
  })

  it("gives every host both move handlers from the detail page", () => {
    const detail = views.find((v) => v.file === "note-set-detail.tsx")
    expect(detail).toBeDefined()
    const names = hosts.flatMap((h) =>
      [...h.source.matchAll(/^export function ([A-Z]\w*)/gm)].map((m) => m[1]),
    )
    const missing = names.flatMap((name) =>
      openingTags(detail?.source ?? "", name).flatMap((tag) =>
        missingProps(tag).map((prop) => `${name}: ${prop}`),
      ),
    )
    expect(missing, "note-set-detail.tsx renders these without a move handler").toEqual([])
  })
})
