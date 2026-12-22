import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { buildFiles, machineCookie, replayToPageMachine } from "./page-machine"

const OLD = "18503deb36ee68"
const NEW = "683dd429f31448"

describe("page machine", () => {
  const files = new Set(["/_next/static/chunks/app/notesett/[id]/page-1a2b.js", "/_next/static/media/font.woff2"])
  const ask = (url: string, headers: Record<string, string> = { cookie: `wos-session=abc; notegruva-web=${OLD}` }) =>
    replayToPageMachine({ url, headers }, files, NEW)

  it("sends a file this build does not have to the machine that made the page", () => {
    expect(ask("/_next/static/chunks/old.js")).toBe(`instance=${OLD};timeout=2s;fallback=force_self`)
    expect(ask("/_next/static/chunks/old.js?dpl=1")).toContain(OLD)
  })

  it("answers what it has itself, also with an encoded address", () => {
    expect(ask("/_next/static/media/font.woff2")).toBeNull()
    expect(ask("/_next/static/chunks/app/notesett/%5Bid%5D/page-1a2b.js")).toBeNull()
  })

  it("answers for its own pages, and where no cookie names a machine", () => {
    expect(ask("/_next/static/chunks/old.js", { cookie: `notegruva-web=${NEW}` })).toBeNull()
    expect(ask("/_next/static/chunks/old.js", {})).toBeNull()
  })

  it("passes a request on once only", () => {
    const cookie = `notegruva-web=${OLD}`
    expect(ask("/_next/static/chunks/old.js", { cookie, "fly-replay-src": `instance=${OLD}` })).toBeNull()
    expect(ask("/_next/static/chunks/old.js", { cookie, "fly-replay-failed": "timeout" })).toBeNull()
  })

  it("passes on nothing but build files, and no odd machine name", () => {
    expect(ask("/notesett")).toBeNull()
    expect(ask("/api/files/x/image")).toBeNull()
    expect(ask("/_next/static/%E0%A4%A", { cookie: "notegruva-web=x;app=other" })).toBeNull()
  })

  it("names the machine in the cookie, and sets none outside Fly", () => {
    expect(machineCookie(OLD)).toBe(`notegruva-web=${OLD}; Path=/; Max-Age=60; HttpOnly; Secure; SameSite=Lax`)
    expect(machineCookie(undefined)).toBeNull()
  })

  it("lists the files of a build by address", () => {
    const dist = mkdtempSync(join(tmpdir(), "dist-"))
    mkdirSync(join(dist, "static/chunks/app"), { recursive: true })
    writeFileSync(join(dist, "static/chunks/a.js"), "")
    writeFileSync(join(dist, "static/chunks/app/b.css"), "")
    expect([...buildFiles(dist)].sort()).toEqual(["/_next/static/chunks/a.js", "/_next/static/chunks/app/b.css"])
  })
})
