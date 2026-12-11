import { describe, it, expect } from "vitest"
import { AGREEMENT_VERSION, SUB_PROCESSORS, agreementHash, agreementHasPlaceholders, agreementText } from "./agreement.js"

describe("agreement", () => {
  it("states its version and lists every sub-processor", () => {
    const text = agreementText()
    expect(text).toContain(`Versjon ${AGREEMENT_VERSION}`)
    for (const s of SUB_PROCESSORS) expect(text).toContain(s.name)
  })

  it("lists no AI vendor: AI is agreed outside this agreement", () => {
    expect(SUB_PROCESSORS.map((s) => s.name).join(" ")).not.toMatch(/anthropic|google|gemini|openai/i)
  })

  it("promises deletion 3 months after the end, as the marketing page does", () => {
    expect(agreementText()).toContain("innen 3 måneder")
    expect(agreementText()).not.toContain("innen 30 dager")
  })

  it("hashes the text with SHA-256", () => {
    expect(agreementHash()).toMatch(/^[0-9a-f]{64}$/)
    expect(agreementHash()).toBe(agreementHash())
  })

  it("reports the placeholders that version 0 still has", () => {
    // Version 0 waits for the processor's name and address and the Sentry region.
    // When those are filled in, flip this to false: the accept page needs it.
    expect(agreementHasPlaceholders()).toBe(true)
  })
})
