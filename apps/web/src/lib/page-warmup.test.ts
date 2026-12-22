import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { pageFiles, pageWarmup, type ModuleCache } from "./page-warmup"

describe("page warm-up", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("finds the files of every page and route in the build", () => {
    const dist = mkdtempSync(join(tmpdir(), "dist-"))
    mkdirSync(join(dist, "server"))
    writeFileSync(
      join(dist, "server/app-paths-manifest.json"),
      JSON.stringify({ "/notesett/page": "app/notesett/page.js", "/api/health/route": "app/api/health/route.js" }),
    )
    expect(pageFiles(dist)).toEqual([join(dist, "server/app/notesett/page.js"), join(dist, "server/app/api/health/route.js")])
  })

  it("is ready once every page is loaded, and stays so", () => {
    const cache: ModuleCache = { "/a.js": { loaded: true }, "/b.js": { loaded: false } }
    const gaveUp = vi.fn()
    const ready = pageWarmup(["/a.js", "/b.js", "/c.js"], cache, gaveUp)
    expect(ready()).toBe(false)
    cache["/b.js"] = { loaded: true }
    expect(ready()).toBe(false)
    cache["/c.js"] = { loaded: true }
    expect(ready()).toBe(true)
    delete cache["/c.js"]
    expect(ready()).toBe(true)
    expect(gaveUp).not.toHaveBeenCalled()
  })

  it("does not hold a deploy back for a page that never loads", () => {
    const gaveUp = vi.fn()
    const ready = pageWarmup(["/a.js", "/broken.js"], { "/a.js": { loaded: true } }, gaveUp)
    vi.advanceTimersByTime(29_000)
    expect(ready()).toBe(false)
    vi.advanceTimersByTime(2_000)
    expect(ready()).toBe(true)
    expect(ready()).toBe(true)
    expect(gaveUp).toHaveBeenCalledExactlyOnceWith(["/broken.js"])
  })
})
