import { describe, expect, it } from "vitest"
import { summarizeVoices } from "./voice-summary.js"
import { computeVoiceValidationSummary } from "../app/notesett/[id]/_components/voice-validation-summary.js"
import type { PageEntry } from "../app/_components/types.js"

function page(id: string, name: string, voice: number, extra: Partial<PageEntry> = {}): PageEntry {
  return {
    id,
    name: `${id}.png`,
    jobId: "",
    cleanStatus: "done",
    activeStage: null,
    pageCategory: "instrument",
    assignedInstrument: { name, key: "", voice },
    ...extra,
  }
}

describe("summarizeVoices", () => {
  it("keeps the counts and names the list pages need", () => {
    const expected = [
      { name: "Flute", key: "", voice: 1, source: "overview" as const },
      { name: "Clarinet", key: "", voice: 1, source: "overview" as const },
      { name: "Tuba", key: "", voice: 1, source: "overview" as const },
    ]
    const pages = [page("a", "Flute", 1), page("b", "Clarinet", 1)]
    const summary = summarizeVoices(computeVoiceValidationSummary(expected, pages))
    expect(summary).toEqual({
      found: 2,
      total: 3,
      missing: ["Tuba"],
      short: [],
      hasOverview: true,
      unplaced: 0,
    })
  })

  it("counts the pages with no voice", () => {
    const pages = [
      page("a", "Flute", 1),
      page("b", "", 0, { pageCategory: null, assignedInstrument: null }),
      page("c", "", 0, { pageCategory: "cover", assignedInstrument: null }),
    ]
    expect(summarizeVoices(computeVoiceValidationSummary(null, pages)).unplaced).toBe(1)
  })

  it("reports a set without an overview as having nothing to check against", () => {
    const pages = [page("a", "Flute", 1), page("b", "Clarinet", 1)]
    const summary = summarizeVoices(computeVoiceValidationSummary(null, pages))
    expect(summary.hasOverview).toBe(false)
    expect(summary.missing).toEqual([])
    expect(summary.found).toBe(2)
    expect(summary.total).toBe(2)
  })
})
