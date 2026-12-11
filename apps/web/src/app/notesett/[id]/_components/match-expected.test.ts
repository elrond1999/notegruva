import { describe, it, expect } from "vitest"
import { matchPagesToExpectedSlots } from "./match-expected"
import type { ExpectedVoice, PageInstrument } from "./match-expected"

function voice(name: string, key: string, voice: number): ExpectedVoice {
  return { name, key, voice }
}

function page(id: string, name: string, key: string, v: number): PageInstrument {
  return { id, name, key, voice: v }
}

describe("matchPagesToExpectedSlots", () => {
  it("never files a junior part under a numbered voice, or the other way", () => {
    const result = matchPagesToExpectedSlots(
      [voice("flute", "", 1), voice("clarinet", "Bb", 99)],
      [page("p1", "flute", "", 99), page("p2", "clarinet", "Bb", 1)],
    )
    expect(result.unmatchedPageIds).toEqual(["p1", "p2"])
  })

  describe("pass 1: exact match (name + key + voice)", () => {
    it("matches pages with identical name, key, and voice", () => {
      const expected = [voice("Trumpet", "Bb", 1), voice("Trumpet", "Bb", 2)]
      const pages = [page("p1", "Trumpet", "Bb", 1), page("p2", "Trumpet", "Bb", 2)]

      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("Trumpet|Bb|1|")).toEqual(["p1"])
      expect(result.slotMatches.get("Trumpet|Bb|2|")).toEqual(["p2"])
      expect(result.unmatchedPageIds).toEqual([])
    })

    it("puts multiple pages into the same slot when they match exactly", () => {
      const expected = [voice("Trombone", "", 1)]
      const pages = [
        page("p1", "Trombone", "", 1),
        page("p2", "Trombone", "", 1),
      ]

      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("Trombone||1|")).toEqual(["p1", "p2"])
      expect(result.unmatchedPageIds).toEqual([])
    })
  })

  describe("pass 2: name + voice, ignore key", () => {
    it("matches when key differs (Bb vs B.C.)", () => {
      const expected = [voice("Baritone", "B.C.", 1)]
      const pages = [page("p1", "Baritone", "Bb", 1)]

      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("Baritone|B.C.|1|")).toEqual(["p1"])
      expect(result.unmatchedPageIds).toEqual([])
    })

    it("does not use pass 2 for slots already filled by pass 1", () => {
      const expected = [voice("Trumpet", "Bb", 1)]
      const pages = [
        page("p1", "Trumpet", "Bb", 1),
        page("p2", "Trumpet", "C", 1),
      ]

      const result = matchPagesToExpectedSlots(expected, pages)

      // p1 matches exactly in pass 1; p2 can't use pass 2 since slot is filled
      expect(result.slotMatches.get("Trumpet|Bb|1|")).toEqual(["p1"])
      expect(result.unmatchedPageIds).toEqual(["p2"])
    })
  })

  describe("pass 3: name-only, closest voice", () => {
    it("matches page to closest unfilled slot by voice number", () => {
      const expected = [voice("Tuba", "", 2)]
      const pages = [page("p1", "Tuba", "", 1)]

      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("Tuba||2|")).toEqual(["p1"])
      expect(result.unmatchedPageIds).toEqual([])
    })

    it("picks the closest voice when multiple slots are empty", () => {
      const expected = [
        voice("Bass Clarinet", "", 2),
        voice("Bass Clarinet", "", 6),
      ]
      const pages = [page("p1", "Bass Clarinet", "", 1)]

      const result = matchPagesToExpectedSlots(expected, pages)

      // voice 1 is closer to voice 2 (diff=1) than to voice 6 (diff=5)
      expect(result.slotMatches.get("Bass Clarinet||2|")).toEqual(["p1"])
      expect(result.slotMatches.get("Bass Clarinet||6|")).toEqual([])
      expect(result.unmatchedPageIds).toEqual([])
    })

    it("does not match across different instrument names", () => {
      const expected = [voice("Trumpet", "Bb", 1)]
      const pages = [page("p1", "Trombone", "", 1)]

      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("Trumpet|Bb|1|")).toEqual([])
      expect(result.unmatchedPageIds).toEqual(["p1"])
    })
  })

  describe("multi-pass priority", () => {
    it("prefers exact match over fuzzy match", () => {
      const expected = [
        voice("Trumpet", "Bb", 1),
        voice("Trumpet", "C", 1),
      ]
      const pages = [page("p1", "Trumpet", "Bb", 1)]

      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("Trumpet|Bb|1|")).toEqual(["p1"])
      expect(result.slotMatches.get("Trumpet|C|1|")).toEqual([])
    })

    it("pass 2 fills slots that pass 1 left empty", () => {
      const expected = [
        voice("Horn", "F", 1),
        voice("Horn", "F", 2),
      ]
      const pages = [
        page("p1", "Horn", "F", 1),   // exact match, pass 1
        page("p2", "Horn", "Eb", 2),  // key differs, pass 2
      ]

      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("Horn|F|1|")).toEqual(["p1"])
      expect(result.slotMatches.get("Horn|F|2|")).toEqual(["p2"])
      expect(result.unmatchedPageIds).toEqual([])
    })

    it("pass 3 fills slots that pass 1 and 2 left empty", () => {
      const expected = [
        voice("Trumpet", "Bb", 1),
        voice("Trumpet", "Bb", 3),
      ]
      const pages = [
        page("p1", "Trumpet", "Bb", 1), // exact, pass 1
        page("p2", "Trumpet", "Bb", 2), // voice 2 not in expected, pass 3 → slot 3
      ]

      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("Trumpet|Bb|1|")).toEqual(["p1"])
      expect(result.slotMatches.get("Trumpet|Bb|3|")).toEqual(["p2"])
      expect(result.unmatchedPageIds).toEqual([])
    })
  })

  describe("unmatched pages", () => {
    it("returns pages with no matching instrument name as unmatched", () => {
      const expected = [voice("Trumpet", "Bb", 1)]
      const pages = [
        page("p1", "Trumpet", "Bb", 1),
        page("p2", "Flute", "", 1),
      ]

      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("Trumpet|Bb|1|")).toEqual(["p1"])
      expect(result.unmatchedPageIds).toEqual(["p2"])
    })

    it("returns all pages as unmatched when no expected instruments", () => {
      const result = matchPagesToExpectedSlots(
        [],
        [page("p1", "Trumpet", "Bb", 1)],
      )

      expect(result.slotMatches.size).toBe(0)
      expect(result.unmatchedPageIds).toEqual(["p1"])
    })
  })

  describe("clef-distinguished slots", () => {
    it("keeps Baritone (Bass Clef) and Baritone (Treble Clef) as separate slots", () => {
      // Same name + key + voice, different clef — must NOT collapse to one slot.
      const expected: ExpectedVoice[] = [
        { name: "baritone", key: "", voice: 1, clef: "bass" },
        { name: "baritone", key: "", voice: 1, clef: "treble" },
      ]
      const pages: PageInstrument[] = [
        { id: "bc-page", name: "baritone", key: "", voice: 1, clef: "bass" },
      ]
      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("baritone||1|bass")).toEqual(["bc-page"])
      expect(result.slotMatches.get("baritone||1|treble")).toEqual([])
      expect(result.unmatchedPageIds).toEqual([])
    })

    it("matches a clefless page to its name+voice slot regardless of slot clef", () => {
      // Files whose clef wasn't detected should still fill a slot when no
      // exact-clef match is available — the clef gate must not block all
      // pages, only ones with a definite conflicting clef.
      const expected: ExpectedVoice[] = [
        { name: "baritone", key: "", voice: 1, clef: "bass" },
      ]
      const pages: PageInstrument[] = [
        { id: "p1", name: "baritone", key: "", voice: 1 },
      ]
      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("baritone||1|bass")).toEqual(["p1"])
      expect(result.unmatchedPageIds).toEqual([])
    })

    it("treats a slot clef of 'c' as soft so a treble part page still matches", () => {
      // Londonderry Air regression: the cover-page template detector falsely
      // tagged the trumpet-solo expected entry with clef "c". The actual part
      // page is treble. C clef is so rare in band music that we treat it as a
      // soft hint, not a hard mismatch, so the part page still matches.
      const expected: ExpectedVoice[] = [
        { name: "trumpet", key: "Bb", voice: 1, clef: "c" },
      ]
      const pages: PageInstrument[] = [
        { id: "solo", name: "trumpet", key: "", voice: 1, clef: "treble" },
      ]
      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.get("trumpet|Bb|1|c")).toEqual(["solo"])
      expect(result.unmatchedPageIds).toEqual([])
    })
  })

  describe("deduplication", () => {
    it("deduplicates identical expected entries", () => {
      const expected = [
        voice("Trumpet", "Bb", 1),
        voice("Trumpet", "Bb", 1),
      ]
      const pages = [page("p1", "Trumpet", "Bb", 1)]

      const result = matchPagesToExpectedSlots(expected, pages)

      expect(result.slotMatches.size).toBe(1)
      expect(result.slotMatches.get("Trumpet|Bb|1|")).toEqual(["p1"])
    })
  })

  describe("realistic scenario", () => {
    it("matches a marching band overview against scanned pages", () => {
      const expected = [
        voice("Oboe", "", 1),
        voice("Clarinet", "Bb", 1),
        voice("Clarinet", "Bb", 2),
        voice("Clarinet", "", 3),
        voice("Bass Clarinet", "", 2),
        voice("Bass Clarinet", "", 6),
        voice("Alto Sax", "", 1),
        voice("Alto Sax", "", 2),
        voice("Baritone Sax", "", 1),
        voice("Tenor Sax", "", 1),
        voice("Trumpet", "Bb", 1),
        voice("Trumpet", "Bb", 3),
        voice("Baritone", "B.C.", 2),
        voice("Trombone", "", 1),
        voice("Tuba", "", 2),
        voice("Percussion", "", 1),
        voice("Timpani", "", 2),
      ]

      const pages = [
        page("oboe", "Oboe", "", 1),
        page("cl1", "Clarinet", "Bb", 1),
        page("cl2", "Clarinet", "Bb", 2),
        page("asx1", "Alto Sax", "", 1),
        page("bsx", "Baritone Sax", "", 1),
        page("tsx", "Tenor Sax", "", 1),
        page("trb", "Trombone", "", 1),
        page("perc", "Percussion", "", 1),
        // These differ in key or voice from expected:
        page("bcl", "Bass Clarinet", "", 1),     // voice 1 → should match slot voice 2
        page("bar", "Baritone", "Bb", 1),        // key Bb, voice 1 → expected B.C. voice 2
        page("tuba", "Tuba", "", 1),             // voice 1 → expected voice 2
        // Genuine extras — not listed on overview:
        page("flute", "Flute", "", 1),
        page("horn1", "Horn", "F", 1),
        page("horn2", "Horn", "F", 2),
        page("bassoon", "Bassoon", "", 1),
      ]

      const result = matchPagesToExpectedSlots(expected, pages)

      // Exact matches
      expect(result.slotMatches.get("Oboe||1|")).toEqual(["oboe"])
      expect(result.slotMatches.get("Clarinet|Bb|1|")).toEqual(["cl1"])
      expect(result.slotMatches.get("Clarinet|Bb|2|")).toEqual(["cl2"])
      expect(result.slotMatches.get("Alto Sax||1|")).toEqual(["asx1"])
      expect(result.slotMatches.get("Baritone Sax||1|")).toEqual(["bsx"])
      expect(result.slotMatches.get("Tenor Sax||1|")).toEqual(["tsx"])
      expect(result.slotMatches.get("Trombone||1|")).toEqual(["trb"])
      expect(result.slotMatches.get("Percussion||1|")).toEqual(["perc"])

      // Fuzzy matches (key/voice relaxation)
      expect(result.slotMatches.get("Bass Clarinet||2|")).toEqual(["bcl"])
      expect(result.slotMatches.get("Baritone|B.C.|2|")).toEqual(["bar"])
      expect(result.slotMatches.get("Tuba||2|")).toEqual(["tuba"])

      // Still missing (no pages scanned)
      expect(result.slotMatches.get("Clarinet||3|")).toEqual([])
      expect(result.slotMatches.get("Bass Clarinet||6|")).toEqual([])
      expect(result.slotMatches.get("Alto Sax||2|")).toEqual([])
      expect(result.slotMatches.get("Trumpet|Bb|1|")).toEqual([])
      expect(result.slotMatches.get("Trumpet|Bb|3|")).toEqual([])
      expect(result.slotMatches.get("Timpani||2|")).toEqual([])

      // Genuine extras
      expect(result.unmatchedPageIds).toEqual(
        expect.arrayContaining(["flute", "horn1", "horn2", "bassoon"]),
      )
      expect(result.unmatchedPageIds).toHaveLength(4)
    })
  })
})
