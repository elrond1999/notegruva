import { describe, it, expect } from "vitest"
import { titleFromSubject } from "./email-subject.js"

describe("titleFromSubject", () => {
  it("keeps a plain song name", () => {
    expect(titleFromSubject("Stars and Stripes Forever")).toBe("Stars and Stripes Forever")
  })

  it("strips a reply prefix", () => {
    expect(titleFromSubject("Re: Loch Lomond")).toBe("Loch Lomond")
  })

  it("strips the Norwegian forward and reply prefixes", () => {
    expect(titleFromSubject("SV: Marsjen")).toBe("Marsjen")
    expect(titleFromSubject("VS: Marsjen")).toBe("Marsjen")
  })

  it("strips stacked prefixes on a forwarded scan", () => {
    expect(titleFromSubject("Fwd: SV: Sørover")).toBe("Sørover")
  })

  it("strips a numbered reply prefix", () => {
    expect(titleFromSubject("Re[2]: Kongesangen")).toBe("Kongesangen")
  })

  it("collapses whitespace", () => {
    expect(titleFromSubject("  Blue   Moon \n")).toBe("Blue Moon")
  })

  it("leaves the set untitled for an empty or missing subject", () => {
    expect(titleFromSubject("")).toBeNull()
    expect(titleFromSubject(null)).toBeNull()
    expect(titleFromSubject("Fwd:")).toBeNull()
  })

  it("rejects device-generated scanner subjects", () => {
    expect(titleFromSubject("Scanned from a Xerox Multifunction Printer")).toBeNull()
    expect(titleFromSubject("Skannet dokument")).toBeNull()
    expect(titleFromSubject("Attached Image")).toBeNull()
    expect(titleFromSubject("IMG_20260831")).toBeNull()
    expect(titleFromSubject("Uten emne")).toBeNull()
  })

  it("rejects a subject long enough to be a message, not a song name", () => {
    expect(titleFromSubject("H".repeat(121))).toBeNull()
  })
})
