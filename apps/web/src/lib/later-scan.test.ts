import { describe, it, expect } from "vitest"
import { keptVersionIds, markedAtMs, pickAfterMark, settleMarkedPages, type PageCopy } from "@/lib/later-scan"

const HOUR = 60 * 60 * 1000
const T = Date.UTC(2026, 10, 11, 12)

/** A copy with no mark. */
const copy = (fileId: string, createdAtMs: number, more: Partial<PageCopy> = {}): PageCopy => ({
  fileId,
  createdAtMs,
  markedAtMs: null,
  ignoredByHand: false,
  ...more,
})

/** A copy a person marked at `at`, uploaded an hour before. */
const marked = (fileId: string, at: number, more: Partial<PageCopy> = {}): PageCopy =>
  copy(fileId, at - HOUR, { markedAtMs: at, ...more })

/** A database row with no mark. */
const row = (id: string, createdAtMs: number, duplicateOfId: string | null = null) => ({
  id,
  duplicateOfId,
  pageCategory: null,
  pageCategorySource: null,
  voiceUnassignedAt: null,
  rescanRequestedAt: null,
  createdAt: new Date(createdAtMs),
})
/** A row a person took off its voice. `at` null is a row from before the stamp. */
const offVoiceRow = (id: string, createdAtMs: number, at: number | null) => ({
  ...row(id, createdAtMs),
  pageCategorySource: "manual" as const,
  voiceUnassignedAt: at === null ? null : new Date(at),
})
/** A row a member marked "Trenger ny skann". */
const flaggedRow = (id: string, createdAtMs: number, at: number) => ({
  ...row(id, createdAtMs),
  rescanRequestedAt: new Date(at),
})

describe("markedAtMs", () => {
  it("is null for a page with no mark", () => {
    expect(markedAtMs(row("a", T))).toBeNull()
  })

  it("is the stamp of the rescan mark, or of the unassign", () => {
    expect(markedAtMs(flaggedRow("a", T - HOUR, T))).toBe(T)
    expect(markedAtMs(offVoiceRow("a", T - HOUR, T))).toBe(T)
  })

  it("is the later of the two when the page has both", () => {
    expect(markedAtMs({ ...offVoiceRow("a", T - HOUR, T), rescanRequestedAt: new Date(T + HOUR) })).toBe(T + HOUR)
    expect(markedAtMs({ ...offVoiceRow("a", T - HOUR, T + HOUR), rescanRequestedAt: new Date(T) })).toBe(T + HOUR)
  })
})

describe("keptVersionIds", () => {
  it("keeps the link of a copy that was there when its page was taken off its voice", () => {
    const rows = [
      offVoiceRow("off", T - 2 * HOUR, T),
      row("older", T - 3 * HOUR, "off"),
      row("between", T - HOUR, "off"),
      row("later", T + HOUR, "off"),
      row("other-page", T - 3 * HOUR),
    ]
    expect(keptVersionIds(rows)).toEqual(["older", "between"])
  })

  it("keeps the link of a copy that was there when its page was marked for a new scan", () => {
    const rows = [
      flaggedRow("flagged", T - 2 * HOUR, T),
      row("older", T - 3 * HOUR, "flagged"),
      row("between", T - HOUR, "flagged"),
      row("later", T + HOUR, "flagged"),
    ]
    expect(keptVersionIds(rows)).toEqual(["older", "between"])
  })

  it("counts an off-voice page with no stamp from its own upload", () => {
    const rows = [offVoiceRow("off", T, null), row("earlier", T - HOUR, "off"), row("later", T + HOUR, "off")]
    expect(keptVersionIds(rows)).toEqual(["earlier"])
  })

  it("keeps no link to a page that has no mark, or is gone", () => {
    const onVoice = { ...row("on-voice", T - HOUR), pageCategory: "instrument" as const, pageCategorySource: "auto" as const }
    const cover = { ...offVoiceRow("cover", T - HOUR, T), pageCategory: "cover" as const }
    const rows = [onVoice, cover, row("a", T - 2 * HOUR, "on-voice"), row("b", T - 2 * HOUR, "cover"), row("c", T - 2 * HOUR, "gone")]
    expect(keptVersionIds(rows)).toEqual([])
  })

  it("keeps no link into a chain: the marked page must be the one in use", () => {
    for (const page of [offVoiceRow("page", T - 2 * HOUR, T), flaggedRow("page", T - 2 * HOUR, T)]) {
      const rows = [row("new", T + HOUR), { ...page, duplicateOfId: "new" }, row("older", T - 3 * HOUR, "page")]
      expect(keptVersionIds(rows)).toEqual([])
    }
  })
})

describe("pickAfterMark", () => {
  it("leaves a page alone when no copy has a mark", () => {
    expect(pickAfterMark([copy("a", T), copy("b", T + HOUR)])).toBeNull()
  })

  it("uses a scan made after the mark, wherever it sorts", () => {
    const replaced = { canonicalId: "new", replacesId: "page" }
    expect(pickAfterMark([marked("page", T), copy("new", T + HOUR)])).toEqual(replaced)
    expect(pickAfterMark([copy("new", T + HOUR), marked("page", T)])).toEqual(replaced)
  })

  it("keeps the marked page over a copy that was already there, wherever it sorts", () => {
    const stays = { canonicalId: "page", replacesId: null }
    expect(pickAfterMark([copy("older", T - 2 * HOUR), marked("page", T)])).toEqual(stays)
    expect(pickAfterMark([marked("page", T), copy("older", T - 2 * HOUR)])).toEqual(stays)
    // Uploaded after the marked page, but before the person spoke.
    expect(pickAfterMark([copy("between", T - HOUR / 2), marked("page", T)])).toEqual(stays)
    // The very moment does not count as after.
    expect(pickAfterMark([copy("same", T), marked("page", T)])).toEqual(stays)
  })

  it("counts a row with no stamp from its own upload: a later scan wins, an earlier one does not", () => {
    const legacy = copy("page", T, { markedAtMs: T })
    expect(pickAfterMark([legacy, copy("later", T + HOUR)])).toEqual({ canonicalId: "later", replacesId: "page" })
    expect(pickAfterMark([copy("earlier", T - HOUR), legacy])).toEqual({ canonicalId: "page", replacesId: null })
  })

  it("takes the first of several newer scans in dedupe's order", () => {
    const copies = [copy("older", T - 2 * HOUR), copy("new-1", T + 2 * HOUR), marked("page", T), copy("new-2", T + HOUR)]
    expect(pickAfterMark(copies)).toEqual({ canonicalId: "new-1", replacesId: "page" })
  })

  it("never uses a copy a member ignored", () => {
    const ignoredNew = copy("new", T + HOUR, { ignoredByHand: true })
    expect(pickAfterMark([ignoredNew, marked("page", T)])).toEqual({ canonicalId: "page", replacesId: null })
  })

  it("does not act for a marked copy a member ignored", () => {
    expect(pickAfterMark([copy("a", T - 2 * HOUR), marked("page", T, { ignoredByHand: true })])).toBeNull()
  })

  it("lets the latest mark speak when two copies have one", () => {
    // "first" was marked, a new scan replaced it, and then that one was marked too.
    const first = marked("first", T)
    const second = copy("second", T + HOUR, { markedAtMs: T + 2 * HOUR })
    expect(pickAfterMark([first, second])).toEqual({ canonicalId: "second", replacesId: null })
    expect(pickAfterMark([first, second, copy("new", T + 3 * HOUR)])).toEqual({
      canonicalId: "new",
      replacesId: "second",
    })
  })
})

describe("settleMarkedPages", () => {
  const link = (fileId: string, duplicateOfId: string, textSimilarity = 1) => ({ fileId, duplicateOfId, textSimilarity })
  const lookup = (copies: PageCopy[]) => (id: string) => copies.find((c) => c.fileId === id)

  it("leaves pages with no marked copy as the stage found them", () => {
    const links = [link("b", "a"), link("d", "c")]
    const result = settleMarkedPages(links, lookup([copy("a", T), copy("b", T), copy("c", T), copy("d", T)]))
    expect(result.duplicates).toEqual(links)
    expect(result.decided.size).toBe(0)
  })

  it("turns the page to the newer scan, with every other copy as its duplicate", () => {
    // The stage picked the marked page; "old" is an earlier copy.
    const links = [link("old", "page", 0.9), link("new", "page", 0.8), link("y", "x")]
    const copies = [marked("page", T), copy("old", T - 2 * HOUR), copy("new", T + HOUR), copy("x", T), copy("y", T)]

    const result = settleMarkedPages(links, lookup(copies))

    expect(result.duplicates).toEqual([link("old", "new", 0.9), link("page", "new", 0.8), link("y", "x")])
    expect([...result.decided]).toEqual([["new", "page"]])
  })

  it("turns the page back to the marked copy when the stage picked an older one", () => {
    const links = [link("page", "old", 0.9)]
    const result = settleMarkedPages(links, lookup([copy("old", T - 2 * HOUR), marked("page", T)]))
    expect(result.duplicates).toEqual([link("old", "page", 0.9)])
    expect([...result.decided]).toEqual([["page", null]])
  })

  it("keeps the links when the stage already picked the newer scan, and still names what it replaces", () => {
    const links = [link("page", "new")]
    const result = settleMarkedPages(links, lookup([copy("new", T + HOUR), marked("page", T)]))
    expect(result.duplicates).toEqual(links)
    expect([...result.decided]).toEqual([["new", "page"]])
  })
})
