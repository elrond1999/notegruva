import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { parseBarFacts, type PageBarFacts } from "./bar-facts.js"
import { musicFeatures, musicPile } from "./match.js"
import { matchVoices, nextReferenceStep, referenceVoices, type ReferencePage } from "./reference.js"

// Tune A and tune B are two lines of one piece; C and D are other pieces.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/made-up-tunes.json", import.meta.url), "utf8")) as {
  pages: Record<string, unknown>
}
const tune = (name: string) => musicFeatures(parseBarFacts(fixture.pages[name]) as PageBarFacts)
const [A, B, C, D] = ["tune-a", "tune-b", "tune-c", "tune-d"].map(tune)
const pile = musicPile([A, B, C, D])

const page = (id: string, instrument: string, family: string, over: Partial<ReferencePage> = {}): ReferencePage => ({
  id,
  voice: `${instrument} ${over.number ?? 1}`,
  instrument,
  number: 1,
  family,
  named: true,
  ...over,
})

describe("referenceVoices", () => {
  it("takes flute, clarinet and alto saxophone first, whole, one voice of each family", () => {
    const voices = referenceVoices([
      page("t1", "tuba", "tuba-bass"),
      page("t2", "tuba", "tuba-bass"),
      page("a1", "alto sax", "saksofon"),
      page("a2", "alto sax", "saksofon"),
      page("c21", "clarinet", "klarinett", { number: 2 }),
      page("c22", "clarinet", "klarinett", { number: 2 }),
      page("c11", "clarinet", "klarinett"),
      page("c12", "clarinet", "klarinett", { named: false }),
      page("f1", "flute", "floyte"),
      page("f2", "flute", "floyte", { named: false }),
    ])
    expect(voices).toEqual([["f1", "f2"], ["c11", "c12"], ["a1", "a2"]])
  })

  it("leaves out percussion, and a voice with no page that names the song", () => {
    const voices = referenceVoices([
      page("d1", "drum set", "slagverk"),
      page("f1", "flute", "floyte", { named: false }),
      page("h1", "horn", "horn"),
    ])
    expect(voices).toEqual([["h1"]])
  })

  it("leaves out a voice far shorter or longer than the set's usual one", () => {
    const pages = (prefix: string, n: number, instrument: string, family: string) =>
      Array.from({ length: n }, (_, i) => page(`${prefix}${i}`, instrument, family))
    const voices = referenceVoices([
      ...pages("f", 1, "flute", "floyte"),
      ...pages("c", 9, "clarinet", "klarinett"),
      ...pages("t", 3, "trumpet", "kornett-trompet"),
      ...pages("h", 3, "horn", "horn"),
      ...pages("b", 3, "tuba", "tuba-bass"),
    ])
    expect(voices.map((v) => v[0])).toEqual(["t0", "h0", "b0"])
  })
})

describe("matchVoices", () => {
  it("gives the pages that match when every page of the shorter voice does", () => {
    const features = new Map([["f1", A], ["c1", B], ["c2", C]])
    expect(matchVoices(["f1"], ["c1", "c2"], features, pile)).toEqual(["f1", "c1"])
  })

  it("gives nothing when a page of the shorter voice matches none", () => {
    const features = new Map([["f1", A], ["f2", D], ["c1", B], ["c2", C]])
    expect(matchVoices(["f1", "f2"], ["c1", "c2"], features, pile)).toBeNull()
  })

  it("leaves out a page that could not be read, and needs one read page of each", () => {
    const features = new Map([["f1", A], ["c1", B]])
    expect(matchVoices(["f1", "f2"], ["c1", "c2"], features, pile)).toEqual(["f1", "c1"])
    expect(matchVoices(["f2"], ["c1"], features, pile)).toBeNull()
  })
})

describe("nextReferenceStep", () => {
  const voices = [["f1"], ["c1"], ["s1"]]

  it("reads the first two voices first", () => {
    expect(nextReferenceStep(voices, new Set(["f1"]), new Map([["f1", A]]), pile)).toEqual({ kind: "read", pageIds: ["c1"] })
  })

  it("does not read the third voice when the first two match", () => {
    const features = new Map([["f1", A], ["c1", B]])
    expect(nextReferenceStep(voices, new Set(["f1", "c1"]), features, pile)).toEqual({ kind: "done", pageIds: ["c1", "f1"] })
  })

  it("tries the third voice with each of the two when they do not match", () => {
    const features = new Map([["f1", C], ["c1", B]])
    expect(nextReferenceStep(voices, new Set(["f1", "c1"]), features, pile)).toEqual({ kind: "read", pageIds: ["s1"] })
    const all = new Map([...features, ["s1", A] as const])
    expect(nextReferenceStep(voices, new Set(["f1", "c1", "s1"]), all, pile)).toEqual({ kind: "done", pageIds: ["s1", "c1"] })
  })

  it("gives no reference when no two voices match, or there are not two", () => {
    const features = new Map([["f1", C], ["c1", B], ["s1", D]])
    expect(nextReferenceStep(voices, new Set(["f1", "c1", "s1"]), features, pile)).toEqual({ kind: "done", pageIds: [] })
    expect(nextReferenceStep([["f1"]], new Set(), new Map(), pile)).toEqual({ kind: "done", pageIds: [] })
  })
})
