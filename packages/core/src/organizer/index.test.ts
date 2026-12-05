import { describe, it, expect } from "vitest"
import { toPageFilingFromAnalysis } from "./index.js"
import type { AnalyzeStageOutput } from "../pipeline/stages/analyze-stage.js"

const makeAnalysis = (overrides?: Partial<AnalyzeStageOutput>): AnalyzeStageOutput => ({
  title: "On Broadway",
  credits: {
    composers: [],
    lyricists: [],
    arrangers: ["Jerry Nowak"],
    recordingArtists: [],
  },
  pages: [
    { fileId: "page-1", instrument: "trumpet", key: "Bb", voice: 1, pageType: "instrument" },
    { fileId: "page-2", instrument: "trumpet", key: "Bb", voice: 2, pageType: "instrument" },
    { fileId: "page-3", instrument: "trombone", key: "", voice: 1, pageType: "instrument" },
    { fileId: "cover", instrument: "", key: "", voice: 0, pageType: "cover" },
  ],
  instruments: [],
  source: "llm",
  confidence: 0.9,
  ...overrides,
})

describe("toPageFilingFromAnalysis", () => {
  it("returns note-set title and arranger with per-page instrument/key/voice", () => {
    const analysis = makeAnalysis()
    const filing = toPageFilingFromAnalysis(analysis, "page-1")
    expect(filing).toEqual({
      title: "On Broadway",
      arranger: "Jerry Nowak",
      instrument: "trumpet",
      key: "Bb",
      voice: 1,
    })
  })

  it("maps different pages to different instruments", () => {
    const analysis = makeAnalysis()
    const filing = toPageFilingFromAnalysis(analysis, "page-3")
    expect(filing.instrument).toBe("trombone")
    expect(filing.key).toBe("")
    expect(filing.voice).toBe(1)
  })

  it("handles cover pages with empty instrument", () => {
    const analysis = makeAnalysis()
    const filing = toPageFilingFromAnalysis(analysis, "cover")
    expect(filing.instrument).toBe("")
    expect(filing.voice).toBe(0)
    expect(filing.title).toBe("On Broadway")
  })

  it("defaults to empty fields for unknown fileId", () => {
    const analysis = makeAnalysis()
    const filing = toPageFilingFromAnalysis(analysis, "unknown")
    expect(filing).toEqual({
      title: "On Broadway",
      arranger: "Jerry Nowak",
      instrument: "",
      key: "",
      voice: 1,
    })
  })

  it("defaults to empty arranger when none in credits", () => {
    const analysis = makeAnalysis({
      credits: { composers: [], lyricists: [], arrangers: [], recordingArtists: [] },
    })
    const filing = toPageFilingFromAnalysis(analysis, "page-1")
    expect(filing.arranger).toBe("")
  })
})
