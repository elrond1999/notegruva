import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"
import { describe, it, expect, afterAll, afterEach, beforeAll } from "vitest"
import { registerVlmProvider, runWithAi, setAiDefault, type VlmProvider, type VlmRequest } from "@notegruva/vlm"
import { LLM_CALL_STAGE, resetMetricsSink, setMetricsSink, type TimingEvent } from "@notegruva/telemetry"
import { detectWithVision, detectRehearsalMarksWithVision } from "./index.js"
import { hasFixtures, privateFixtures } from "../../../../test-support/private-fixtures.js"

const FIXTURES = privateFixtures(join(dirname(fileURLToPath(import.meta.url)), "../orient/fixtures"))
const baritonePage = join(FIXTURES, "loch-lomond-baritone-2-flipped.png")

/**
 * Swappability proof: register a fake VlmProvider and assert that both
 * sheet-music vision tasks route their prompts through it and parse its reply.
 */

const originalProvider = process.env.VLM_PROVIDER

function useFake(transcribe: (req: VlmRequest) => Promise<string | null>): VlmRequest[] {
  const seen: VlmRequest[] = []
  const fake: VlmProvider = {
    name: "fake",
    available: () => true,
    transcribe: async (req) => {
      seen.push(req)
      return { text: await transcribe(req), model: "fake-1", serviceTier: "flex", usage: { inputTokens: 1500, outputTokens: 20 } }
    },
  }
  registerVlmProvider("fake-test", () => fake)
  process.env.VLM_PROVIDER = "fake-test"
  return seen
}

// Model calls are off unless a caller allows them (`ai-policy`). Every
// provider in this file is a fake, so nothing leaves the machine.
beforeAll(() => setAiDefault(true))
afterAll(() => setAiDefault(false))

afterEach(() => {
  if (originalProvider === undefined) delete process.env.VLM_PROVIDER
  else process.env.VLM_PROVIDER = originalProvider
})

describe("detectWithVision routes through the registered VLM provider", () => {
  it("sends the OCR prompt and returns the provider's text", async () => {
    const seen = useFake(async () => "Trumpet [treble-clef]\nOn Broadway")
    const result = await detectWithVision(Buffer.from("img"))
    expect(result).toBe("Trumpet [treble-clef]\nOn Broadway")
    expect(seen).toHaveLength(1)
    expect(seen[0].prompt).toContain("sheet music OCR assistant")
    expect(seen[0].maxTokens).toBe(1024)
  })

  it("returns null when no provider is available", async () => {
    const fake: VlmProvider = { name: "off", available: () => false, transcribe: async () => ({ text: "x" }) }
    registerVlmProvider("fake-off", () => fake)
    process.env.VLM_PROVIDER = "fake-off"
    expect(await detectWithVision(Buffer.from("img"))).toBeNull()
  })
})

describe("detectRehearsalMarksWithVision routes through the registered VLM provider", () => {
  it("sends the rehearsal prompt and parses the JSON letter array", async () => {
    const seen = useFake(async () => '["A", "b", "C", "12", "DD"]')
    const result = await detectRehearsalMarksWithVision(Buffer.from("img"))
    // Lowercase upper-cased, non-single-letter entries dropped.
    expect(result).toEqual(["A", "B", "C"])
    expect(seen[0].prompt).toContain("rehearsal letter")
    expect(seen[0].maxTokens).toBe(256)
  })

  it("takes the last array when the model reasons in prose first", async () => {
    // A reply shape a thinking model really gave.
    useFake(async () => 'The boxed letters are [A] and [B] in each piece.\n\nListing them:\n\n["A", "B", "A", "B"]')
    expect(await detectRehearsalMarksWithVision(Buffer.from("img"))).toEqual(["A", "B"])
  })

  it("propagates provider errors so the caller can record letters as unknown", async () => {
    useFake(async () => {
      throw new Error("boom")
    })
    // Swallowing errors here is what let failed calls masquerade as
    // letterless pages and flag complete voices as missing pages.
    await expect(detectRehearsalMarksWithVision(Buffer.from("img"))).rejects.toThrow("boom")
  })

  it("strips code fences before parsing", async () => {
    useFake(async () => '```json\n["G", "H"]\n```')
    expect(await detectRehearsalMarksWithVision(Buffer.from("img"))).toEqual(["G", "H"])
  })

  it("sends a non-image buffer as a single full-page call", async () => {
    const seen = useFake(async () => '["A"]')
    await detectRehearsalMarksWithVision(Buffer.from("img"))
    expect(seen).toHaveLength(1)
  })
})

describe("detectRehearsalMarksWithVision bands large pages", () => {
  // A real prod-sized scan (4676×6613), far over the ~1.15MP per-image
  // budget of a model that resamples, so the detector must split it into
  // two bands.
  const page = hasFixtures(baritonePage) ? readFileSync(baritonePage) : Buffer.alloc(0)

  it.skipIf(!hasFixtures(baritonePage))("queries two overlapping bands and unions their letters in order", async () => {
    let call = 0
    const seen = useFake(async () => (call++ === 0 ? '["K", "L"]' : '["L", "M", "N"]'))
    const result = await detectRehearsalMarksWithVision(page)
    expect(seen).toHaveLength(2)
    // Each band is pre-resized to the budget, not the original buffer.
    for (const req of seen) {
      expect(req.image.length).toBeLessThan(page.length)
      expect(req.image.equals(page)).toBe(false)
    }
    // Overlap duplicates collapse; band order preserved.
    expect(result).toEqual(["K", "L", "M", "N"])
  })

  it("discards partial marks when the second band has no usable reply", async () => {
    const largeImage = await sharp({
      create: { width: 600, height: 1800, channels: 3, background: "white" },
    }).png().toBuffer()
    let call = 0
    const seen = useFake(async () => (call++ === 0 ? '["A", "B"]' : null))

    expect(await detectRehearsalMarksWithVision(largeImage)).toBeNull()
    expect(seen).toHaveLength(2)
  })

  it.skipIf(!hasFixtures(baritonePage))("fails the whole page when any band call fails", async () => {
    let call = 0
    useFake(async () => {
      if (call++ === 0) return '["A", "B"]'
      throw new Error("boom")
    })
    // Half a page's letters would read as "the other half is missing
    // pages" downstream — a failed band must fail the page, never return
    // the surviving half.
    await expect(detectRehearsalMarksWithVision(page)).rejects.toThrow("boom")
  })
})

describe("every VLM call is recorded as an llm.call timing event", () => {
  afterEach(() => resetMetricsSink())

  function captureEvents(): TimingEvent[] {
    const events: TimingEvent[] = []
    setMetricsSink({ record: (e) => void events.push(e) })
    return events
  }

  it("records task, provider, model, tier, usage and the caller's context", async () => {
    const events = captureEvents()
    useFake(async () => '["A"]')
    await detectRehearsalMarksWithVision(Buffer.from("img"), undefined, {
      noteSetId: "set1",
      fileId: "file1",
      pageNumber: 3,
    })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      stage: LLM_CALL_STAGE,
      success: true,
      noteSetId: "set1",
      fileId: "file1",
      pageNumber: 3,
      detail: {
        task: "rehearsal-marks",
        provider: "fake",
        model: "fake-1",
        serviceTier: "flex",
        usage: { inputTokens: 1500, outputTokens: 20 },
      },
    })
  })

  it("records an unusable rehearsal reply as a failed call with usage and unknown letters", async () => {
    const events = captureEvents()
    useFake(async () => null)

    expect(await detectRehearsalMarksWithVision(Buffer.from("img"))).toBeNull()
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      success: false,
      detail: { serviceTier: "flex", usage: { inputTokens: 1500, outputTokens: 20 } },
    })
  })

  it("records a failed call with its error and still throws", async () => {
    const events = captureEvents()
    useFake(async () => {
      throw new Error("429 rate limited")
    })
    await expect(detectWithVision(Buffer.from("img"))).rejects.toThrow("429")
    expect(events).toHaveLength(1)
    expect(events[0].success).toBe(false)
    expect(events[0].detail).toMatchObject({ task: "ocr-vision", error: "429 rate limited" })
  })
})

describe("with no vision model installed", () => {
  it("both vision tasks answer null, also for work that may use AI", async () => {
    delete process.env.VLM_PROVIDER
    expect(await detectWithVision(Buffer.from("img"))).toBeNull()
    expect(await detectRehearsalMarksWithVision(Buffer.from("img"))).toBeNull()
  })
})

describe("an organization that has not opted in to AI", () => {
  it.skipIf(!hasFixtures(baritonePage))("sends no page to the provider from either vision task", async () => {
    const seen = useFake(async () => '["A"]')
    const png = readFileSync(baritonePage)
    const [text, marks] = await runWithAi(false, () =>
      Promise.all([detectWithVision(png), detectRehearsalMarksWithVision(png)]),
    )
    expect(text).toBeNull()
    expect(marks).toBeNull()
    expect(seen).toHaveLength(0)
  })
})
