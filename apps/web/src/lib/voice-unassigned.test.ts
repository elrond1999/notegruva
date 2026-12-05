import { describe, it, expect } from "vitest"
import { categoryRulesOutVoice, isOffVoice, offVoiceAtMs, placedByHand } from "@/lib/voice-unassigned"

const HOUR = 60 * 60 * 1000
const T = Date.UTC(2026, 10, 11, 12)

describe("categoryRulesOutVoice", () => {
  it("is true for a category a person set that is not instrument", () => {
    expect(categoryRulesOutVoice({ pageCategory: "cover", pageCategorySource: "manual" })).toBe(true)
    expect(categoryRulesOutVoice({ pageCategory: "overview", pageCategorySource: "manual" })).toBe(true)
    expect(categoryRulesOutVoice({ pageCategory: null, pageCategorySource: "manual" })).toBe(true)
  })

  it("is false for an instrument page and for a category analysis set", () => {
    expect(categoryRulesOutVoice({ pageCategory: "instrument", pageCategorySource: "manual" })).toBe(false)
    expect(categoryRulesOutVoice({ pageCategory: "cover", pageCategorySource: "auto" })).toBe(false)
    expect(categoryRulesOutVoice({ pageCategory: null, pageCategorySource: null })).toBe(false)
  })
})

describe("offVoiceAtMs", () => {
  const createdAt = new Date(T - HOUR)

  it("is the stamp of a page taken off its voice", () => {
    const page = { pageCategory: null, pageCategorySource: "manual" as const, voiceUnassignedAt: new Date(T), createdAt }
    expect(isOffVoice(page)).toBe(true)
    expect(offVoiceAtMs(page)).toBe(T)
  })

  it("falls back to the page's upload for a row from before the stamp existed", () => {
    const page = { pageCategory: null, pageCategorySource: "manual" as const, voiceUnassignedAt: null, createdAt }
    expect(offVoiceAtMs(page)).toBe(T - HOUR)
  })

  it("is null for a page that has a category or that analysis left empty, even with an old stamp", () => {
    const stamp = { voiceUnassignedAt: new Date(T), createdAt }
    expect(offVoiceAtMs({ pageCategory: "cover", pageCategorySource: "manual", ...stamp })).toBeNull()
    expect(offVoiceAtMs({ pageCategory: "instrument", pageCategorySource: "manual", ...stamp })).toBeNull()
    expect(offVoiceAtMs({ pageCategory: null, pageCategorySource: null, ...stamp })).toBeNull()
  })
})

describe("placedByHand", () => {
  it("is true for a voice or a category a person set", () => {
    expect(placedByHand({ pageCategory: "instrument", pageCategorySource: "auto", assignedInstrumentSource: "manual" })).toBe(true)
    expect(placedByHand({ pageCategory: "cover", pageCategorySource: "manual", assignedInstrumentSource: null })).toBe(true)
  })

  it("is false for what analysis set, and for a page taken off its voice", () => {
    expect(placedByHand({ pageCategory: "instrument", pageCategorySource: "auto", assignedInstrumentSource: "auto" })).toBe(false)
    expect(placedByHand({ pageCategory: null, pageCategorySource: null, assignedInstrumentSource: null })).toBe(false)
    expect(placedByHand({ pageCategory: null, pageCategorySource: "manual", assignedInstrumentSource: null })).toBe(false)
  })
})

