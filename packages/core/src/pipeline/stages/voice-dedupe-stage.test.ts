import { describe, it, expect } from "vitest"
import type { Clef } from "@notegruva/parser"
import {
  executeVoiceDedupeStage,
  type VoiceDedupeFileInput,
} from "./voice-dedupe-stage.js"

interface FileOpts {
  sortOrder?: number
  createdAtMs?: number
  imageHash?: string
  pageIndex?: number
  clef?: Clef
  scanCut?: boolean
  approvedAtMs?: number
  pickedAtMs?: number
  fullText?: string
  firstPage?: boolean
  rawLines?: string[]
}

function file(
  id: string,
  slot: string,
  ocrText: string,
  opts: FileOpts = {},
): VoiceDedupeFileInput {
  return {
    fileId: id,
    slot,
    ocrText,
    sortOrder: opts.sortOrder ?? 0,
    createdAtMs: opts.createdAtMs ?? 0,
    ...(opts.imageHash ? { imageHash: opts.imageHash } : {}),
    ...(opts.pageIndex !== undefined ? { pageIndex: opts.pageIndex } : {}),
    ...(opts.clef !== undefined ? { clef: opts.clef } : {}),
    ...(opts.scanCut !== undefined ? { scanCut: opts.scanCut } : {}),
    ...(opts.approvedAtMs !== undefined ? { approvedAtMs: opts.approvedAtMs } : {}),
    ...(opts.pickedAtMs !== undefined ? { pickedAtMs: opts.pickedAtMs } : {}),
    ...(opts.fullText !== undefined ? { fullText: opts.fullText } : {}),
    ...(opts.firstPage !== undefined ? { firstPage: opts.firstPage } : {}),
    ...(opts.rawLines !== undefined ? { rawLines: opts.rawLines } : {}),
  }
}

// Convenience hash constants. Each 16 hex chars = 64 bits. We pick pairs
// whose Hamming distance is well inside (≤ 10) or well outside (≥ 20) the
// default dhashThreshold so tests don't depend on the exact cutoff.
const PAGE1_HASH_A = "0000000000000000"
const PAGE1_HASH_B = "0000000000000007" // 3 bits from A — "same page"
const PAGE2_HASH_A = "00000000ffff0000" // 16 bits from A — "different page"
const PAGE2_HASH_B = "00000000ffff0007" // 3 bits from PAGE2_HASH_A

describe("executeVoiceDedupeStage", () => {
  it("returns no duplicates for an empty input", () => {
    const out = executeVoiceDedupeStage({ files: [] })
    expect(out.duplicates).toEqual([])
  })

  it("returns no duplicates for a single file in a slot", () => {
    const out = executeVoiceDedupeStage({
      files: [file("a", "cornet|Bb|1", "1st Bb Cornet - 2")],
    })
    expect(out.duplicates).toEqual([])
  })

  it("flags identical OCR within a slot", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "cornet|Bb|1", "1st Bb Cornet - 2"),
        file("b", "cornet|Bb|1", "1st Bb Cornet - 2"),
      ],
    })
    expect(out.duplicates).toHaveLength(1)
    expect(out.duplicates[0]).toMatchObject({
      fileId: "b",
      duplicateOfId: "a",
      slot: "cornet|Bb|1",
    })
  })

  it("flags OCR-wobble twins (Bh vs Bb)", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "cornet|Bb|2", "2nd Bb Cornet - 2"),
        file("b", "cornet|Bb|2", "2nd Bh Cornet - 2"),
      ],
    })
    expect(out.duplicates).toHaveLength(1)
    expect(out.duplicates[0].fileId).toBe("b")
  })

  it("does not merge different pages of the same voice (low text sim, no dHash)", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file(
          "a",
          "clarinet|Bb|1",
          "Christmas Joy 1st Bb Clarinet arr. by Sammy Nestico",
        ),
        file(
          "b",
          "clarinet|Bb|1",
          "1st Bb Clarinet - 3 allegro molto crescendo a tempo ritardando",
        ),
      ],
    })
    expect(out.duplicates).toEqual([])
  })

  it("does not merge across different slots even with identical text and image", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "cornet|Bb|1", "Christmas Joy arr. by Sammy Nestico", { imageHash: PAGE1_HASH_A }),
        file("b", "cornet|Bb|2", "Christmas Joy arr. by Sammy Nestico", { imageHash: PAGE1_HASH_A }),
      ],
    })
    expect(out.duplicates).toEqual([])
  })

  it("leaves empty-OCR-only slots alone when no image hash is available", () => {
    // Without dHash and without OCR, we have nothing to compare. Pages stay
    // as individual primaries rather than blindly collapsing.
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "tuba||1", ""),
        file("b", "tuba||1", ""),
        file("c", "tuba||1", "   "),
      ],
    })
    expect(out.duplicates).toEqual([])
  })

  it("does not merge text-only pages when OCR is below minTextLen", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "timpani||1", "d=d"),
        file("b", "timpani||1", "d=d"),
      ],
    })
    expect(out.duplicates).toEqual([])
  })

  it("merges chains of three identical pages into a single primary", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "cornet|Bb|2", "Christmas Joy 2nd Bb Cornet arr. by Sammy Nestico", { createdAtMs: 1 }),
        file("b", "cornet|Bb|2", "Christmas Joy 2nd Bh Cornet arr. by Sammy Nestico", { createdAtMs: 2 }),
        file("c", "cornet|Bb|2", "Christmas Joy 2nd Bb Cornet arr. by Sammy Nestico", { createdAtMs: 3 }),
      ],
    })
    expect(out.duplicates).toHaveLength(2)
    for (const dup of out.duplicates) {
      expect(dup.duplicateOfId).toBe("a")
    }
    expect(out.duplicates.map((d) => d.fileId).sort()).toEqual(["b", "c"])
  })

  it("keeps the scan a member picked as the primary, after an approved one", () => {
    const files = [
      file("first", "trombone||1", "", { sortOrder: 801, createdAtMs: 100, imageHash: PAGE1_HASH_A }),
      file("picked", "trombone||1", "", { sortOrder: 901, createdAtMs: 200, imageHash: PAGE1_HASH_B, scanCut: true, pickedAtMs: 1000 }),
    ]
    expect(executeVoiceDedupeStage({ files }).duplicates.map((d) => [d.fileId, d.duplicateOfId])).toEqual([["first", "picked"]])
    files[0] = { ...files[0], approvedAtMs: 1 }
    expect(executeVoiceDedupeStage({ files }).duplicates.map((d) => [d.fileId, d.duplicateOfId])).toEqual([["picked", "first"]])
  })

  it("keeps the scan a member approved as the primary, the latest approval first", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("first", "trombone||1", "", { sortOrder: 801, createdAtMs: 100, imageHash: PAGE1_HASH_A }),
        file("approved-old", "trombone||1", "", { sortOrder: 901, createdAtMs: 200, imageHash: PAGE1_HASH_B, approvedAtMs: 1000 }),
        file("approved-new", "trombone||1", "", { sortOrder: 3501, createdAtMs: 900, imageHash: PAGE1_HASH_B, scanCut: true, approvedAtMs: 2000 }),
      ],
    })
    expect(out.duplicates.map((d) => [d.fileId, d.duplicateOfId]).sort()).toEqual([
      ["approved-old", "approved-new"],
      ["first", "approved-new"],
    ])
  })

  it("keeps a complete rescan as the primary over an earlier cut scan of the same page", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("cut", "trombone||1", "", { sortOrder: 801, createdAtMs: 100, imageHash: PAGE1_HASH_A, scanCut: true }),
        file("late", "trombone||1", "", { sortOrder: 3501, createdAtMs: 900, imageHash: PAGE1_HASH_B }),
        file("full", "trombone||1", "", { sortOrder: 801, createdAtMs: 300, imageHash: PAGE1_HASH_B }),
      ],
    })
    expect(out.duplicates.map((d) => [d.fileId, d.duplicateOfId]).sort()).toEqual([
      ["cut", "full"],
      ["late", "full"],
    ])
  })

  it("keeps the earliest primary when every scan of the page is cut", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("b", "timpani||1", "", { sortOrder: 2, imageHash: PAGE1_HASH_B, scanCut: true }),
        file("a", "timpani||1", "", { sortOrder: 1, imageHash: PAGE1_HASH_A, scanCut: true }),
      ],
    })
    expect(out.duplicates).toMatchObject([{ fileId: "b", duplicateOfId: "a" }])
  })

  it("picks primary by (sortOrder, createdAtMs, fileId) deterministically", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("zzz", "cornet|Bb|1", "1st Bb Cornet - 2", { sortOrder: 5, createdAtMs: 500 }),
        file("mmm", "cornet|Bb|1", "1st Bb Cornet - 2", { sortOrder: 0, createdAtMs: 200 }),
        file("aaa", "cornet|Bb|1", "1st Bb Cornet - 2", { sortOrder: 0, createdAtMs: 100 }),
      ],
    })
    expect(out.duplicates).toHaveLength(2)
    for (const dup of out.duplicates) {
      expect(dup.duplicateOfId).toBe("aaa")
    }
  })

  it("honours a custom textThreshold", () => {
    const input = {
      files: [
        file("a", "horn|F|1", "1st Horn in F Christmas"),
        file("b", "horn|F|1", "2nd Horn in F Jingle Bells"),
      ],
    }
    const lax = executeVoiceDedupeStage(input, { textThreshold: 0.1 })
    expect(lax.duplicates).toHaveLength(1)

    const strict = executeVoiceDedupeStage(input, { textThreshold: 0.99 })
    expect(strict.duplicates).toEqual([])
  })

  it("honours a custom minTextLen", () => {
    const input = {
      files: [
        file("a", "timpani||1", "d=d"),
        file("b", "timpani||1", "d=d"),
      ],
    }
    expect(executeVoiceDedupeStage(input, { minTextLen: 2 }).duplicates)
      .toHaveLength(1)
    expect(executeVoiceDedupeStage(input, { minTextLen: 10 }).duplicates)
      .toEqual([])
  })

  it("records text similarity and image distance on each pair", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "cornet|Bb|1", "1st Bb Cornet - 2", { imageHash: PAGE1_HASH_A }),
        file("b", "cornet|Bb|1", "1st Bb Cornet - 2", { imageHash: PAGE1_HASH_B }),
      ],
    })
    expect(out.duplicates).toHaveLength(1)
    expect(out.duplicates[0].textSimilarity).toBeCloseTo(1, 5)
    expect(out.duplicates[0].imageDistance).toBe(3)
  })

  it("does not re-compare an already-demoted file", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "cornet|Bb|1", "1st Bb Cornet - 2 pageA", { createdAtMs: 1 }),
        file("b", "cornet|Bb|1", "1st Bb Cornet - 2 pageA", { createdAtMs: 2 }),
        file("c", "cornet|Bb|1", "1st Bb Cornet - 2 pageA", { createdAtMs: 3 }),
      ],
    })
    expect(out.duplicates.every((d) => d.duplicateOfId === "a")).toBe(true)
    expect(out.duplicates).toHaveLength(2)
  })

  // -- dHash-based matching ----------------------------------------------------

  it("merges pages with matching dHash even when OCR is empty on one side", () => {
    // Page-1 scans can fail OCR (especially when the heading is sparse), but
    // dHash still says "same physical page".
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "tuba||1", "Basses - 1 heading content that passes minTextLen", { imageHash: PAGE1_HASH_A, createdAtMs: 1 }),
        file("b", "tuba||1", "", { imageHash: PAGE1_HASH_B, createdAtMs: 2 }),
      ],
    })
    expect(out.duplicates).toHaveLength(1)
    expect(out.duplicates[0]).toMatchObject({ fileId: "b", duplicateOfId: "a" })
  })

  it("keeps page 1 and page 2 separate when their dHashes differ", () => {
    // Two distinct physical pages of the same voice produce very different
    // dHashes. Even with sparse OCR on one side they should NOT merge.
    const out = executeVoiceDedupeStage({
      files: [
        file("page1", "tuba||1", "Basses heading content for page one", { imageHash: PAGE1_HASH_A, createdAtMs: 1 }),
        file("page2", "tuba||1", "Basses - 2 tempo allegro page two", { imageHash: PAGE2_HASH_A, createdAtMs: 2 }),
      ],
    })
    expect(out.duplicates).toEqual([])
  })

  it("clusters multiple scans of page 1 and page 2 into two primaries", () => {
    // Realistic tuba||1 shape: 2 scans of page 1 (one with empty OCR), 3
    // scans of page 2 (varying OCR quality). The two clusters stay distinct,
    // duplicates within each cluster are merged.
    const out = executeVoiceDedupeStage({
      files: [
        file("p1a", "tuba||1", "Basses heading content for page one", { imageHash: PAGE1_HASH_A, createdAtMs: 1 }),
        file("p1b", "tuba||1", "", { imageHash: PAGE1_HASH_B, createdAtMs: 2 }),
        file("p2a", "tuba||1", "Basses - 2 tempo allegro page two", { imageHash: PAGE2_HASH_A, createdAtMs: 3 }),
        file("p2b", "tuba||1", "Basses - 2 tempo", { imageHash: PAGE2_HASH_B, createdAtMs: 4 }),
        file("p2c", "tuba||1", "", { imageHash: PAGE2_HASH_B, createdAtMs: 5 }),
      ],
    })
    const byFile = new Map(out.duplicates.map((d) => [d.fileId, d.duplicateOfId]))
    expect(byFile.get("p1b")).toBe("p1a")
    expect(byFile.get("p2b")).toBe("p2a")
    expect(byFile.get("p2c")).toBe("p2a")
    expect(out.duplicates).toHaveLength(3)
  })

  // -- maxPagesPerSlot overflow ------------------------------------------------

  it("enforces maxPagesPerSlot by demoting overflow to the nearest primary by dHash", () => {
    // Three distinct-content pages in a slot capped at 2. The overflow gets
    // demoted to the primary with the smallest dHash distance, not simply
    // the first one in sort order.
    const out = executeVoiceDedupeStage(
      {
        files: [
          file("a", "horn|F|3", "alpha bravo charlie delta echo foxtrot golf", { imageHash: PAGE1_HASH_A, createdAtMs: 1 }),
          file("b", "horn|F|3", "lima mike november oscar papa quebec romeo", { imageHash: PAGE2_HASH_A, createdAtMs: 2 }),
          file("c", "horn|F|3", "xray yankee zulu one two three four five", { imageHash: PAGE2_HASH_B, createdAtMs: 3 }),
        ],
      },
      { maxPagesPerSlot: 2 },
    )
    expect(out.duplicates).toHaveLength(1)
    // c is overflow; b has the closer dHash, so c → b.
    expect(out.duplicates[0]).toMatchObject({
      fileId: "c",
      duplicateOfId: "b",
      slot: "horn|F|3",
    })
  })

  it("does not trigger maxPagesPerSlot when the slot is already within the cap", () => {
    const out = executeVoiceDedupeStage(
      {
        files: [
          file("a", "flute||1", "Christmas Joy 1st & 2nd Flutes arr. Nestico"),
          file("b", "flute||1", "1st & 2nd Flutes - 2 allegro"),
        ],
      },
      { maxPagesPerSlot: 2 },
    )
    expect(out.duplicates).toEqual([])
  })

  it("leaves slots at or below the cap untouched even with distinct content", () => {
    const out = executeVoiceDedupeStage(
      {
        files: [
          file("p1", "tuba||1", "alpha bravo charlie delta echo foxtrot", { imageHash: PAGE1_HASH_A }),
          file("p2", "tuba||1", "xray yankee zulu one two three four five", { imageHash: PAGE2_HASH_A }),
        ],
      },
      { maxPagesPerSlot: 2 },
    )
    expect(out.duplicates).toEqual([])
  })

  // -- pageIndex guard ---------------------------------------------------------

  it("never merges files with distinct explicit pageIndex", () => {
    // Shared instrument-header text inflates textSim above the 0.5 threshold
    // on short OCR, which used to falsely merge page 1 and page 2 of the
    // same voice. The explicit pageIndex should short-circuit that.
    const out = executeVoiceDedupeStage({
      files: [
        file("page1", "clarinet|Bb|3", "Christmas Joy 3rd Bb Clarinet", { pageIndex: 1, createdAtMs: 1 }),
        file("page2", "clarinet|Bb|3", "3rd Bb Clarinet - 2", { pageIndex: 2, createdAtMs: 2 }),
      ],
    })
    expect(out.duplicates).toEqual([])
  })

  it("still merges files with matching pageIndex in the same slot", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "clarinet|Bb|3", "3rd Bb Clarinet - 2 allegro", { pageIndex: 2, createdAtMs: 1 }),
        file("b", "clarinet|Bb|3", "3rd Bb Clarinet - 2 allegro", { pageIndex: 2, createdAtMs: 2 }),
      ],
    })
    expect(out.duplicates).toHaveLength(1)
    expect(out.duplicates[0]).toMatchObject({ fileId: "b", duplicateOfId: "a" })
  })

  it("treats a missing pageIndex as implicit page 1 (still merges real duplicates)", () => {
    // The page-1 header often has no explicit marker; the guard must not
    // over-protect those against real duplicates of page 1.
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "clarinet|Bb|3", "Christmas Joy 3rd Bb Clarinet arr Nestico", { createdAtMs: 1 }),
        file("b", "clarinet|Bb|3", "Christmas Joy 3rd Bb Clarinet arr Nestico", { pageIndex: 1, createdAtMs: 2 }),
      ],
    })
    expect(out.duplicates).toHaveLength(1)
  })

  it("protects a page-1 scan with no marker from merging with a page-2 scan", () => {
    // Real-world regression: page-1 OCR has no trailing "- N" suffix so
    // parser leaves pageIndex undefined. Page-2 OCR reads "3rd Bb Clarinet
    // - 2". Shared instrument header inflates textSim above 0.5. Treating
    // undefined as implicit 1 keeps them apart.
    const out = executeVoiceDedupeStage({
      files: [
        file("page1", "clarinet|Bb|3", "Christmas Joy 3rd Bb Clarinet arr Nestico", { createdAtMs: 1 }),
        file("page2", "clarinet|Bb|3", "3rd Bb Clarinet - 2", { pageIndex: 2, createdAtMs: 2 }),
      ],
    })
    expect(out.duplicates).toEqual([])
  })

  it("keeps all pages when maxPagesPerSlot overflow has distinct pageIndex", () => {
    // Rare three-page voice: cap is 2, but explicit page markers override
    // the heuristic — all three survive.
    const out = executeVoiceDedupeStage(
      {
        files: [
          file("p1", "clarinet|Bb|3", "3rd Bb Clarinet", { pageIndex: 1, createdAtMs: 1 }),
          file("p2", "clarinet|Bb|3", "3rd Bb Clarinet - 2", { pageIndex: 2, createdAtMs: 2 }),
          file("p3", "clarinet|Bb|3", "3rd Bb Clarinet - 3", { pageIndex: 3, createdAtMs: 3 }),
        ],
      },
      { maxPagesPerSlot: 2 },
    )
    expect(out.duplicates).toEqual([])
  })

  it("never merges files in the same slot with distinct clef detections", () => {
    // Real-world regression: a "baritone | voice 1 | key ''" slot can hold
    // two different physical parts — a treble-clef B♭ baritone and a bass-
    // clef concert baritone. Their dHashes can land within the lenient
    // voice-dedupe threshold of 10 when both pages are mostly empty staves,
    // and stripped OCR is empty for both. Distinct clef is ground truth.
    const out = executeVoiceDedupeStage({
      files: [
        file("treble", "baritone||1", "arranged by Sammy Nestico", {
          imageHash: PAGE1_HASH_A,
          clef: "treble",
          createdAtMs: 1,
        }),
        file("bass", "baritone||1", "arranged by Sammy Nestico", {
          imageHash: PAGE1_HASH_B,
          clef: "bass",
          createdAtMs: 2,
        }),
      ],
    })
    expect(out.duplicates).toEqual([])
  })

  it("still merges within a slot when clef matches on both sides", () => {
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "baritone||1", "1st Baritone", {
          imageHash: PAGE1_HASH_A,
          clef: "treble",
          createdAtMs: 1,
        }),
        file("b", "baritone||1", "1st Baritone", {
          imageHash: PAGE1_HASH_B,
          clef: "treble",
          createdAtMs: 2,
        }),
      ],
    })
    expect(out.duplicates).toHaveLength(1)
    expect(out.duplicates[0]).toMatchObject({ fileId: "b", duplicateOfId: "a" })
  })

  it("does not merge a page-2 scan onto page 1 when dHash is far apart, even if stripped OCR collapses to just the instrument label", () => {
    // Real-world regression (A Starlit Fantasy, 1st Flute): the title-bearing
    // page-1 scan and the bare page-2 scan share only the instrument label
    // after set-wide boilerplate stripping. textSim then comes out ~1.0,
    // but the dHashes differ by 28 bits — physically different sheets. dHash
    // must veto the text-only merge whenever both sides have a hash.
    const PAGE1_HASH = "e4b4b69692b2ace8"
    const PAGE2_HASH = "f2b28aaaa6da9e96" // 28 bits from PAGE1_HASH
    const out = executeVoiceDedupeStage({
      files: [
        file("page1", "flute|C|1", "1st Flute in C", {
          imageHash: PAGE1_HASH,
          createdAtMs: 1,
        }),
        file("page2", "flute|C|1", "1st Flute in C", {
          imageHash: PAGE2_HASH,
          createdAtMs: 2,
        }),
      ],
    })
    expect(out.duplicates).toEqual([])
  })

  it("falls back to the page-index / dHash signal when only one side has a clef", () => {
    // One-sided clef detection is treated as "unknown vs known": the clef
    // guard does not activate, so the pair still merges on a strong dHash
    // match. Clef detection is best-effort and frequently misses one of two
    // genuine scans of the same physical sheet.
    const out = executeVoiceDedupeStage({
      files: [
        file("a", "baritone||1", "1st Baritone", {
          imageHash: PAGE1_HASH_A,
          clef: "treble",
          createdAtMs: 1,
        }),
        file("b", "baritone||1", "1st Baritone", {
          imageHash: PAGE1_HASH_B,
          createdAtMs: 2,
        }),
      ],
    })
    expect(out.duplicates).toHaveLength(1)
  })

  it("keeps all pages when maxPagesPerSlot overflow has a distinct clef", () => {
    const out = executeVoiceDedupeStage(
      {
        files: [
          file("treble", "baritone||1", "Baritone", {
            imageHash: PAGE1_HASH_A,
            clef: "treble",
            createdAtMs: 1,
          }),
          file("bass1", "baritone||1", "Baritone", {
            imageHash: PAGE1_HASH_B,
            clef: "bass",
            createdAtMs: 2,
          }),
          file("bass2", "baritone||1", "Baritone", {
            imageHash: PAGE2_HASH_A,
            clef: "bass",
            createdAtMs: 3,
          }),
        ],
      },
      { maxPagesPerSlot: 2 },
    )
    // treble must NOT be demoted (distinct clef from both bass entries).
    // bass2 also stays put: it shares clef with bass1, but its dHash sits 16
    // bits away — too far for the overflow pass to collapse them as the same
    // physical page. The cap is a re-scan catcher, not a forced collapse.
    expect(out.duplicates).toEqual([])
  })

  it("does not demote overflow whose dHash is far from every primary (Loch Lomond regression)", () => {
    // Real-world bug: a baritone||1 slot held four pages after the main pass
    // — two clef-distinguished pairs (treble p1, treble p2, bass p1, bass p2).
    // The treble pair shared (clef=treble, pageIndex=undefined→1) with each
    // other so the overflow pass at maxPagesPerSlot=2 demoted the page-1
    // scan onto the page-2 primary — even though their dHashes differ by 25
    // bits (physically different sheets). The cap is meant as a last-resort
    // catch for re-scans we couldn't otherwise detect, not a guillotine for
    // legitimate page sequences. Demotion must require an image match.
    const TREBLE_P1 = "c1a4e6c896daa6b2" // real page-1 hash from production
    const TREBLE_P2 = "9aaea59293a68592" // real page-2 hash (distance 25 from P1)
    const BASS_P1   = "a1a4e6c8a49ab6b3"
    const BASS_P2   = "a1a4e6cca69ab6b3"

    const out = executeVoiceDedupeStage(
      {
        files: [
          file("trebleP2", "baritone||1", "Baritone G 2", { imageHash: TREBLE_P2, clef: "treble", createdAtMs: 1 }),
          file("bassP2",   "baritone||1", "Baritone 9 2",  { imageHash: BASS_P2,   clef: "bass",   createdAtMs: 2, pageIndex: 2 }),
          file("bassP1",   "baritone||1", "Baritone 9",    { imageHash: BASS_P1,   clef: "bass",   createdAtMs: 3 }),
          file("trebleP1", "baritone||1", "arranged by Sammy Nestico", { imageHash: TREBLE_P1, clef: "treble", createdAtMs: 4 }),
        ],
      },
      { maxPagesPerSlot: 2 },
    )

    // trebleP1 must NOT be merged into trebleP2 — their dHash is far apart.
    const dups = out.duplicates.map((d) => d.fileId)
    expect(dups).not.toContain("trebleP1")
  })

  it("still demotes overflow that has a close dHash to a compatible primary", () => {
    // The dHash gate must not over-protect: a scan-twin (≤ dhashThreshold)
    // that overflowed the cap should still merge.
    const out = executeVoiceDedupeStage(
      {
        files: [
          file("primaryA", "horn|F|1", "alpha bravo charlie delta", { imageHash: "0000000000000000", clef: "treble", createdAtMs: 1 }),
          file("primaryB", "horn|F|1", "lima mike november oscar", { imageHash: "00000000ffff0000", clef: "treble", createdAtMs: 2 }),
          // overflow: very close dHash to primaryA but text wildly different
          file("overflow", "horn|F|1", "xray yankee zulu", { imageHash: "0000000000000003", clef: "treble", createdAtMs: 3 }),
        ],
      },
      { maxPagesPerSlot: 2 },
    )
    expect(out.duplicates).toHaveLength(1)
    expect(out.duplicates[0]).toMatchObject({ fileId: "overflow", duplicateOfId: "primaryA" })
  })

  // -- self-similar arrangement (That's Entertainment) regression -------------
  // Real production hashes from note set wsu5l90YOnjhlwVHbcadK. Every part is
  // the same arrangement in one publisher's house style, so pages are unusually
  // self-similar and OCR is pure music-notation noise (below minTextLen). The
  // only signal is within-slot dHash, and the default threshold (15) is
  // calibrated to the gap these cases establish.

  it("merges a re-scanned single page whose dHash drifted past the old threshold", () => {
    // "2nd Bb Cornet" scanned twice. The second scan is cropped/scaled tighter
    // and carries a handwritten mark, pushing the dHash to 13 bits — over the
    // old threshold of 10, under the calibrated 15. They are the same page.
    const out = executeVoiceDedupeStage({
      files: [
        file("side1", "cornet|Bb|2", "", { imageHash: "7392e4c89cc8aae2", createdAtMs: 1 }),
        file("side22", "cornet|Bb|2", "", { imageHash: "f092e6aaa4ccaa60", createdAtMs: 2 }),
      ],
    })
    expect(out.duplicates).toHaveLength(1)
    expect(out.duplicates[0]).toMatchObject({ fileId: "side22", duplicateOfId: "side1" })
    expect(out.duplicates[0].imageDistance).toBe(13)
  })

  it("keeps distinct parts collapsed into one slot apart (drums 17-19 bits)", () => {
    // Three genuinely different percussion parts — "4 Pitch Drums",
    // "3 Pitch Drums", "Field Drums" — that the parser lumped into a single
    // "drums||1" slot. Their dHashes sit 17-19 bits apart: different pages,
    // not re-scans. The calibrated threshold (15) must not collapse them.
    const out = executeVoiceDedupeStage(
      {
        files: [
          file("fourPitch", "drums||1", "", { imageHash: "70c2e6e6acdea662", createdAtMs: 1 }),
          file("threePitch", "drums||1", "", { imageHash: "70a4aaa8aa92a262", createdAtMs: 2 }),
          file("field", "drums||1", "", { imageHash: "b0968682d2cea262", createdAtMs: 3 }),
        ],
      },
      { maxPagesPerSlot: 2 },
    )
    expect(out.duplicates).toEqual([])
  })

  it("honours a custom dhashThreshold", () => {
    // PAGE1_HASH_A ↔ PAGE2_HASH_A differ by 16 bits. Default 10 keeps them
    // apart; relaxed 20 merges them.
    const input = {
      files: [
        file("a", "tuba||1", "", { imageHash: PAGE1_HASH_A }),
        file("b", "tuba||1", "", { imageHash: PAGE2_HASH_A }),
      ],
    }
    const strict = executeVoiceDedupeStage(input, { dhashThreshold: 10 })
    expect(strict.duplicates).toEqual([])
    const lax = executeVoiceDedupeStage(input, { dhashThreshold: 20 })
    expect(lax.duplicates).toHaveLength(1)
  })

  describe("full page text", () => {
    // Real extract output from set NfT2szZwPNfmlBYP4_iUp (2026-11-18): each
    // page scanned twice, the second copy squeezed to another aspect ratio,
    // so the dHash drifted 16 and 19 bits, past the threshold of 15.
    const CREDITS = "Svein Gundersen/Trygve Hoff"
    const FOOTER = "Noteservice / ISMN 979-0-2617-0363-5 / Copyright © Norsk Noteservice as, Oslo. www.noteservice.no"
    const header = (label: string) => `${CREDITS}\n${label}\nDen store stjerna\nArr: Idar Torskangerpoll`
    const clarinet1 = {
      a: { hash: "ba98aa8cba909ab2", full: `${CREDITS} / Clarinet in Bb 1 / Den store stjerna / Arr: Idar Torskangerpoll / Moderato / 10 mf / ${FOOTER}` },
      b: { hash: "9ac88e96dac8ceb2", full: `${CREDITS} / Clarinet in Bb 1 / Den store stjerna / Arr: Idar Torskangerpoll / Moderato / mt / Noteservice  / ISMN 979-0-2617-0363-5 / Copyright @ Norsk Noteservice as, Oslo. www.noteservice.no` },
    }
    const trumpet3 = {
      a: { hash: "b282aeaea2b69ab2", full: `${CREDITS} / Trumpet in Bb 3 / Den store stjerna / Arr: Idar Torskangerpoll / Moderato / Con Moto / O / O / o / o / LE / o / 0. / 0. / 2. / 2. / On / 0r / S. / 6. / ${FOOTER}` },
      b: { hash: "9ac3e296d296cc92", full: `${CREDITS} / Trumpet in Bb 3 / Den store stjerna / Arr: Idar Torskangerpoll / Moderato / Con Moto / o / a / a / i / e / 0. / 0. / O / ${FOOTER}` },
    }

    it("merges a rescan at another scale whose dHash drifted past the threshold", () => {
      const out = executeVoiceDedupeStage({
        files: [
          file("cl-side12", "clarinet|Bb|1", header("Clarinet in Bb 1"), { imageHash: clarinet1.a.hash, fullText: clarinet1.a.full, sortOrder: 1102 }),
          file("cl-side20", "clarinet|Bb|1", header("Clarinet in Bb 1"), { imageHash: clarinet1.b.hash, fullText: clarinet1.b.full, sortOrder: 1902 }),
          file("tp-side1", "trumpet|Bb|3", header("Trumpet in Bb 3"), { imageHash: trumpet3.a.hash, fullText: trumpet3.a.full, sortOrder: 2 }),
          file("tp-side24", "trumpet|Bb|3", header("Trumpet in Bb 3"), { imageHash: trumpet3.b.hash, fullText: trumpet3.b.full, sortOrder: 2302 }),
        ],
      })
      expect(out.duplicates.map((d) => [d.fileId, d.duplicateOfId])).toEqual([
        ["cl-side20", "cl-side12"],
        ["tp-side24", "tp-side1"],
      ])
      expect(out.duplicates[0].imageDistance).toBe(16)
      expect(out.duplicates[0].fullTextSimilarity).toBeGreaterThanOrEqual(0.9)
      expect(out.duplicates[1].imageDistance).toBe(19)
    })

    it("keeps alike pages apart below the threshold (real vocal pages, 0.86)", () => {
      // Two different vocal pages of one set with the same passages and
      // tempo marks in another layout: the closest non-twin pair in
      // production on 2026-11-18.
      const out = executeVoiceDedupeStage({
        files: [
          file("v1", "vocal|C|1", "", {
            imageHash: "c286a884d4ee8ca4",
            fullText: 'e / e / Moderato =90 / "Julius glade sang" / >mp 106 f / fr / fr / 3. / 4 e / 2 0 / 139 "Sov i ro" Andante espressivo =72 / 1 136 / "Sov i ro" / 6 C 9 / 151 Poco piu mosso / 159 Rit. e Morendo / e / e',
          }),
          file("v2", "vocal|C|1", "", {
            imageHash: "88c0ac96889492e6",
            fullText: '106 mf / fr / fr / e / e /  101 1S "Julius glade sang" Moderato =90   R f  . F / Andante espressivo =72 / 139 "Sov i ro" / C ip / C a9 / 151 Poco piu mosso / e / e / e / e / 159 Rit. e Morendo',
          }),
        ],
      })
      expect(out.duplicates).toEqual([])
    })

    it("never merges distinct page markers, however alike the full text", () => {
      const out = executeVoiceDedupeStage({
        files: [
          file("p1", "clarinet|Bb|1", "", { imageHash: clarinet1.a.hash, fullText: clarinet1.a.full }),
          file("p2", "clarinet|Bb|1", "", { imageHash: clarinet1.b.hash, fullText: clarinet1.a.full, pageIndex: 2 }),
        ],
      })
      expect(out.duplicates).toEqual([])
    })

    it("does not merge on a full text too short to be evidence", () => {
      const out = executeVoiceDedupeStage({
        files: [
          file("a", "horn|F|1", "", { imageHash: PAGE1_HASH_A, fullText: "Horn in F 1 / Moderato" }),
          file("b", "horn|F|1", "", { imageHash: PAGE2_HASH_A, fullText: "Horn in F 1 / Moderato" }),
        ],
      })
      expect(out.duplicates).toEqual([])
    })

    it("lets the full text carry an overflow demotion past the dHash gate", () => {
      // Three primaries in a slot capped at two: the third is a rescan of
      // the first that only the full text recognizes.
      const out = executeVoiceDedupeStage(
        {
          files: [
            file("first", "clarinet|Bb|1", "", { imageHash: clarinet1.a.hash, fullText: clarinet1.a.full, sortOrder: 1 }),
            file("other", "clarinet|Bb|1", "", { imageHash: PAGE2_HASH_A, sortOrder: 2 }),
            file("rescan", "clarinet|Bb|1", "", { imageHash: clarinet1.b.hash, fullText: clarinet1.b.full, sortOrder: 3 }),
          ],
        },
        { maxPagesPerSlot: 2 },
      )
      expect(out.duplicates.map((d) => [d.fileId, d.duplicateOfId])).toEqual([["rescan", "first"]])
    })
  })

  // -- a page whose number OCR missed ------------------------------------------

  describe("an unnumbered rescan of a numbered page", () => {
    // Real hashes from set LixLBCbG-SKWAiO2x0VWH (Holiday Cheer, 2026-11-22).
    // Page 2 of each part prints the footer "Holiday Cheer - 2"; a second
    // scan of page 2 did not get it read, so it had no page number and the
    // guard took it for page 1: 14 voices kept three pages.
    const tuba = {
      p1: "d8f0ae9ccab294e8",
      p2: "82b2eace88a6bab2",
      rescan: "a2b2caca8aaebab2", // 5 bits from p2
    }

    it("pairs the rescan with the numbered page it copies", () => {
      const out = executeVoiceDedupeStage(
        {
          files: [
            file("p1", "tuba||1", "HOLIDAY CHEER Tuba", { imageHash: tuba.p1, sortOrder: 1, firstPage: true }),
            file("p2", "tuba||1", "TUBA", { imageHash: tuba.p2, sortOrder: 8702, pageIndex: 2 }),
            file("rescan", "tuba||1", "TUBA Easy Swing Winter Wonderland", { imageHash: tuba.rescan, sortOrder: 10303 }),
          ],
        },
        { maxPagesPerSlot: 2 },
      )
      expect(out.duplicates).toHaveLength(1)
      expect(out.duplicates[0]).toMatchObject({ fileId: "rescan", duplicateOfId: "p2", imageDistance: 5 })
    })

    it("pairs up to 13 bits (Horn 2, the farthest twin in that set)", () => {
      const out = executeVoiceDedupeStage({
        files: [
          file("p2", "horn|F|2", "F HORN 2", { imageHash: "9290da8e8a968e92", sortOrder: 1, pageIndex: 2 }),
          file("rescan", "horn|F|2", "holiday F HORN 2", { imageHash: "8298f2ca8aaeb690", sortOrder: 2 }),
        ],
      })
      expect(out.duplicates.map((d) => [d.fileId, d.duplicateOfId, d.imageDistance])).toEqual([["rescan", "p2", 13]])
    })

    it("keeps a credited page 1 apart from page 2, however close the image", () => {
      const out = executeVoiceDedupeStage({
        files: [
          file("p1", "tuba||1", "HOLIDAY CHEER Tuba", { imageHash: tuba.rescan, firstPage: true }),
          file("p2", "tuba||1", "TUBA", { imageHash: tuba.p2, pageIndex: 2 }),
        ],
      })
      expect(out.duplicates).toEqual([])
    })

    it("keeps real neighbouring pages at 15 bits apart (prod, A Home Alone Christmas)", () => {
      // Clarinet 3 page 3 ("A Home Alone Christmas 3", read without the
      // dash, so no number) and page 4: 15 bits, no credits on either.
      const out = executeVoiceDedupeStage(
        {
          files: [
            file("p3", "clarinet|Bb|3", "B CLARINET 3", { imageHash: "9a9a929282a6b8b0", sortOrder: 1 }),
            file("p4", "clarinet|Bb|3", "B CLARINET 3", { imageHash: "c2929aba8a8aeab2", sortOrder: 2, pageIndex: 4 }),
          ],
        },
        { maxPagesPerSlot: 2 },
      )
      expect(out.duplicates).toEqual([])
    })

    it("lets no text carry the pair, only the image", () => {
      const full = "TUBA / Easy Swing / 86 Winter Wonderland / 70 Richly / Optional Ending / Silver Bells / mf / f / rit."
      const out = executeVoiceDedupeStage(
        {
          files: [
            file("p1", "tuba||1", "Tuba", { imageHash: PAGE1_HASH_A, sortOrder: 1, firstPage: true }),
            file("p2", "tuba||1", "TUBA Winter Wonderland", { imageHash: PAGE1_HASH_B, sortOrder: 2, pageIndex: 2, fullText: full }),
            file("other", "tuba||1", "TUBA Winter Wonderland", { imageHash: PAGE2_HASH_B, sortOrder: 3, fullText: full }),
          ],
        },
        { maxPagesPerSlot: 2 },
      )
      expect(out.duplicates).toEqual([])
    })
  })

  describe("pages of one voice that print different music", () => {
    // One voice of a song book: every page has the same layout, so the
    // hashes sit within the threshold of each other (*18 Christmas Songs*
    // in production: 6 to 15 bits, 46 pages hidden, 2026-12-10).
    const SLOT = "part 1|C|1|"
    const song = (id: string, n: number, title: string, imageHash: string, sortOrder: number) =>
      file(id, SLOT, "Part 1 in C", {
        imageHash,
        sortOrder,
        rawLines: ["Part 1 in C", `${n}. ${title}`, "mf", "Arr.: Jérôme Naulais"],
        fullText: `Part 1 in C\n${n}. ${title}\nmf\nArr.: Jérôme Naulais`,
      })

    it("keeps every song of a song book, in the main pass and under the cap", () => {
      const out = executeVoiceDedupeStage(
        {
          files: [
            song("s6", 6, "Il Est Né Le Divin Enfant", "0000000000000000", 1),
            song("s11", 11, "O Holy Night", "0000000000000003", 2),
            song("s15", 15, "Still, Still, Still", "000000000000000f", 3),
            song("s17", 17, "We Wish You A Merry Christmas", "00000000000000ff", 4),
          ],
        },
        { maxPagesPerSlot: 2 },
      )
      expect(out.duplicates).toEqual([])
    })

    it("still puts a second scan of a song behind its own first scan", () => {
      const out = executeVoiceDedupeStage(
        {
          files: [
            song("s6", 6, "Il Est Né Le Divin Enfant", "0000000000000000", 1),
            song("s11", 11, "O Holy Night", "0000000000000003", 2),
            song("s15", 15, "Still, Still, Still", "000000000000000f", 3),
            // Closest in image to song 6, but it prints song 15.
            song("s15-again", 15, "Still, Still, Still", "0000000000000001", 4),
          ],
        },
        { maxPagesPerSlot: 2 },
      )
      expect(out.duplicates.map((d) => [d.fileId, d.duplicateOfId])).toEqual([["s15-again", "s15"]])
    })

    it("keeps two parts that got one voice: the part lines differ", () => {
      const part = (id: string, n: number, imageHash: string, sortOrder: number) =>
        file(id, "horn|F|1|", "F Horn", {
          imageHash,
          sortOrder,
          rawLines: ["IT'S BEGINNING TO LOOK", "LIKE CHRISTMAS", `PART ${n}`, "F Horn", "Arranged by MICHAEL BROWN"],
        })
      const out = executeVoiceDedupeStage(
        { files: [part("part-3", 3, PAGE1_HASH_A, 1), part("part-4", 4, PAGE1_HASH_B, 2), part("part-4-again", 4, PAGE1_HASH_A, 3)] },
        { maxPagesPerSlot: 2 },
      )
      expect(out.duplicates.map((d) => [d.fileId, d.duplicateOfId])).toEqual([["part-4-again", "part-4"]])
    })

    it("pairs them as before when no lines are passed", () => {
      const bare = (id: string, imageHash: string, sortOrder: number) => file(id, SLOT, "Part 1 in C", { imageHash, sortOrder })
      const out = executeVoiceDedupeStage({ files: [bare("a", "0000000000000000", 1), bare("b", "0000000000000003", 2)] })
      expect(out.duplicates).toHaveLength(1)
    })
  })
})

it("prefers sharp copies of one voice while honouring manual selection", () => {
  const soft = { ...file("a", "horn", "Horn in F", { imageHash: PAGE1_HASH_A }), softStaffLines: true }
  const clear = file("b", "horn", "Horn in F", { imageHash: PAGE1_HASH_B, sortOrder: 1 })
  const primary = (first: VoiceDedupeFileInput) =>
    executeVoiceDedupeStage({ files: [first, clear] }).duplicates[0]?.duplicateOfId
  expect(primary(soft)).toBe("b")
  expect(primary({ ...soft, placedByHand: true })).toBe("a")
  expect(primary({ ...soft, approvedAtMs: 1 })).toBe("a")
})

describe("executeVoiceDedupeStage: a clipped copy loses to a whole one", () => {
  // Two scans of one page of *Highlights From GREASE*: the earlier one is a
  // photocopy cut on the left before scanning, so the scanner saw no cut.
  const whole = ["Highlights From GREASE", "B TENOR SAXOPHONE", "Arranged by PAUL MURTHA", "Highlights from Grease - 1"]
  const clipped = ["ighlights From GREASE", "ENOR SAXOPHONE", "Arranged by PAUL MURTH", "hlights from Grease - 1"]
  const text = "Fast Rock Moderately Born To Hand Jive"
  const pages = () => [
    { ...file("cut", "tenor sax", text, { sortOrder: 1, imageHash: "0000000000000000" }), edgeLines: clipped },
    { ...file("whole", "tenor sax", text, { sortOrder: 2, imageHash: "0000000000000001" }), edgeLines: whole },
  ]

  it("makes the whole copy the primary although it came later", () => {
    const { duplicates } = executeVoiceDedupeStage({ files: pages() })
    expect(duplicates.map((d) => [d.fileId, d.duplicateOfId])).toEqual([["cut", "whole"]])
  })

  it("keeps a copy a member approved, clipped or not", () => {
    const files = pages()
    files[0] = { ...files[0], approvedAtMs: 5 }
    const { duplicates } = executeVoiceDedupeStage({ files })
    expect(duplicates.map((d) => [d.fileId, d.duplicateOfId])).toEqual([["whole", "cut"]])
  })
})

describe("executeVoiceDedupeStage: a copy written on in pencil loses to a clean one", () => {
  const whole = ["Highlights From GREASE", "B TENOR SAXOPHONE", "Arranged by PAUL MURTHA", "Highlights from Grease - 1"]
  const clipped = ["ighlights From GREASE", "ENOR SAXOPHONE", "Arranged by PAUL MURTH", "hlights from Grease - 1"]
  const text = "Fast Rock Moderately Born To Hand Jive"
  const pages = () => [
    { ...file("marked", "tenor sax", text, { sortOrder: 1, imageHash: "0000000000000000" }), edgeLines: whole, pencil: 661 },
    { ...file("clean", "tenor sax", text, { sortOrder: 2, imageHash: "0000000000000001" }), edgeLines: whole, pencil: 0 },
  ]
  const pairs = (files: ReturnType<typeof pages>) =>
    executeVoiceDedupeStage({ files }).duplicates.map((d) => [d.fileId, d.duplicateOfId])

  it("makes the clean copy the primary although it came later", () => {
    expect(pairs(pages())).toEqual([["marked", "clean"]])
  })

  it("keeps a copy a member approved or picked, pencil or not", () => {
    for (const chosen of [{ approvedAtMs: 5 }, { pickedAtMs: 5 }]) {
      const files = pages()
      files[0] = { ...files[0], ...chosen }
      expect(pairs(files)).toEqual([["clean", "marked"]])
    }
  })

  it("keeps a whole copy with pencil over a clean copy that is clipped", () => {
    const files = pages()
    files[1] = { ...files[1], edgeLines: clipped }
    expect(pairs(files)).toEqual([["clean", "marked"]])
  })

  it("changes nothing when the pencil was not measured", () => {
    const files = pages().map(({ pencil: _pencil, ...f }) => f)
    expect(pairs(files)).toEqual([["clean", "marked"]])
  })
})
