import { it, expect, vi, beforeEach, afterEach } from "vitest"
import { POST } from "./route"
import { transcript } from "./transcript"
import { combinePages, scoreResponse, cleanXML, cleanHomrPage, measureCount } from "@/lib/studio/xml"
import { shiftFor, estimate } from "@/lib/studio/types"
const f = vi.hoisted(() => ({
  director: vi.fn(),
  access: vi.fn(),
  voices: vi.fn(),
  insert: vi.fn(),
  kick: vi.fn(),
}))
vi.mock("@/lib/auth", () => ({ directorGuard: f.director, getOrgIdOrNull: () => "org" }))
vi.mock("@/lib/studio/library", () => ({ voices: f.voices, readerBlock: f.access }))
vi.mock("@/lib/studio/reuse", () => ({
  planVoice: async () => ({ plan: [{ hash: "a" }, { hash: "b" }], complete: false }),
}))
vi.mock("@/lib/studio/queue", () => ({ kick: f.kick }))
vi.mock("@/db", () => ({ db: { insert: () => ({ values: f.insert }) } }))
const voice = { name: "Kornett", id: "v", pages: ["a", "b"], shift: -2, score: false }
const example = { fifths: -1, beats: 4, beatType: 4, clef: "G", bars: ["Bb4:6 A4:2 R:8"], uncertain: [1] }
const page = transcript(JSON.stringify(example))
function order(change: object = {}, origin = "https://example.org") {
  return POST(
    new Request(origin, {
      method: "POST",
      headers: { origin, "X-Notegruva-Reader": "studio", "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "order",
        set: "set",
        token: crypto.randomUUID(),
        confirmed: true,
        source: "openai",
        selection: [voice],
        ...change,
      }),
    }),
  )
}
beforeEach(() => {
  vi.stubEnv("APP_URL", "https://example.org")
  vi.stubEnv("NOTESTUDIO_ENABLED", "true")
  f.director.mockResolvedValue(null)
  f.access.mockResolvedValue("")
  f.voices.mockResolvedValue({ set: { id: "set" }, list: [voice] })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})
it("requires a director and the active organization for a title edit", async () => {
  const rename = { action: "rename", title: "New title" }
  f.director.mockResolvedValueOnce(new Response(null, { status: 403 }))
  expect((await order(rename)).status).toBe(403)
  f.voices.mockResolvedValueOnce(null)
  expect((await order(rename)).status).toBe(404)
  expect(f.kick).not.toHaveBeenCalled()
})
it("requires same origin, confirmation, role, feature and current pages", async () => {
  expect((await order({}, "https://other.example")).status).toBe(403)
  expect((await order({ confirmed: false })).status).toBe(400)
  f.director.mockResolvedValueOnce(new Response(null, { status: 403 }))
  expect((await order()).status).toBe(403)
  f.access.mockResolvedValueOnce("disabled")
  expect((await order()).status).toBe(403)
  f.voices.mockResolvedValueOnce(null)
  expect((await order()).status).toBe(404)
  expect((await order({ selection: [{ id: "v", pages: ["a"] }] })).status).toBe(409)
  vi.stubEnv("NOTESTUDIO_ENABLED", "false")
  expect((await order()).status).toBe(404)
  expect(f.insert).not.toHaveBeenCalled()
  expect(f.kick).not.toHaveBeenCalled()
})
it.each(["openai", "homr"])("enqueues one job per voice with %s", async (source) => {
  const token = crypto.randomUUID()
  const response = await order({ action: "quote", token, source, confirmed: false })
  const { quote } = await response.json()
  expect(f.insert).not.toHaveBeenCalled()
  expect(f.kick).not.toHaveBeenCalled()
  if (source === "openai") {
    expect((await order({ source, token, quote, force: true })).status).toBe(409)
    expect((await order({ source, token, quote, target: 62 })).status).toBe(409)
    expect((await order({ source, token, quote, confirmed: false })).status).toBe(400)
  }
  expect((await order({ source, token, quote })).status).toBe(202)
  expect(f.insert).toHaveBeenCalledWith([expect.objectContaining({ source, voice: "v", pages: ["a", "b"] })])
  expect(f.kick).toHaveBeenCalledOnce()
})
it("preserves tempo, uncertain bars, percussion, transposition and page order", () => {
  const xml = combinePages([page, transcript(JSON.stringify({ ...example, bpm: 126 }))], voice)
  for (const tag of [
    "<alter>-1</alter>",
    "<dot/>",
    "<rest/>",
    "<words>?</words>",
    '<measure number="2">',
    "<chromatic>-2</chromatic>",
    'tempo="126"',
  ])
    expect(xml).toContain(tag)
  expect(transcript(JSON.stringify({ ...example, clef: "P", bars: ["X:16"] }))).toContain(
    "<chord/><unpitched>",
  )
  expect(shiftFor("piccolo", "Db")).toBe(13)
  expect(estimate(2, false)).toContain("1,20")
})
it.each([
  ["Bb", -26],
  ["Eb", -21],
  ["B♭", -26],
  ["E♭", -21],
] as const)("writes the full concert shift for %s treble-clef tuba", (key, expected) => {
  const shift = shiftFor("tuba", key, "treble")
  const xml = combinePages([page], { ...voice, name: "Tuba", shift })
  expect(xml).toContain(`<chromatic>${expected}</chromatic>`)
  expect(shiftFor("tuba", key, "bass")).toBe(0)
})
it("keeps treble-clef cornet transposition independent of tuba", () => {
  expect(shiftFor("cornet", "Bb", "treble")).toBe(-2)
  expect(shiftFor("cornet", "Eb", "treble")).toBe(3)
})
it("rejects markup, external references and unaligned staves", () => {
  expect(() => transcript(JSON.stringify({ ...example, bars: ["<script/>"] }))).toThrow()
  expect(() => cleanXML(page.replace("<note>", "<note><image/>"))).toThrow()
  const first = { ...example, name: "First", shift: -2 },
    second = { ...example, name: "Second" }
  expect(() =>
    scoreResponse(JSON.stringify({ parts: [first, { ...second, bars: ["R:16", "R:16"] }] })),
  ).toThrow()
  const full = scoreResponse(JSON.stringify({ parts: [first, second] }))
  expect(cleanXML(full)).toContain('<part id="P2">')
  expect(() => combinePages([full], voice)).toThrow()
})

it("keeps printed navigation as fixed MusicXML without expanding bars or injecting text", () => {
  const xml = transcript(
    JSON.stringify({
      ...example,
      bars: ["R:16", "R:16", "R:16"],
      signs: { 1: ["start", "segno", "<bad/>"], 2: ["repeat", "toCoda"], 3: ["ds"] },
    }),
  )
  expect(cleanXML(xml).match(/<measure /g)).toHaveLength(3)
  for (const tag of [
    'direction="forward"',
    'direction="backward"',
    'segno="1"',
    'tocoda="1"',
    'dalsegno="1"',
  ])
    expect(xml).toContain(tag)
  expect(xml).not.toContain("<bad")
})

it("retains paired legato marks across barlines without creating ties or dangling slurs", () => {
  const xml = transcript(JSON.stringify({ ...example, bars: ["R:12 C4:4(", "D4:4) E4:4( F4:8"] }))
  expect(xml.match(/<slur type="\w+"/g)).toEqual(['<slur type="start"', '<slur type="stop"'])
  expect(xml).not.toContain("<tie")
})

it("recognizes printed expression, rehearsal letters and an encoded line break with fixed tags", () => {
  const xml = transcript(
    JSON.stringify({
      ...example,
      bars: ["C4:4 D4:4 E4:8", "F4:16"],
      signs: { 1: ["box:<bad/>"], 2: ["box:17", "line"] },
      marks: { "1.1": ["mf", "accent", "crescendo", "<bad/>"], "1.3": ["staccato"], "2.1": ["stop"] },
    }),
  )
  for (const mark of [
    "<dynamics><mf/>",
    "<accent/>",
    "<staccato/>",
    '<wedge type="crescendo"/>',
    '<wedge type="stop"/>',
    '<print new-system="yes"/>',
    '<rehearsal enclosure="rectangle">17</rehearsal>',
  ])
    expect(cleanXML(xml)).toContain(mark)
  expect(xml).not.toContain("bad")
})
it("moves homr's empty boundary measures without dropping rests", () => {
  const first = '<measure><print new-system="yes"/></measure>'
  const rest =
    '<measure><barline location="left"><repeat direction="forward"/></barline><note><rest/><duration>4</duration></note><barline location="right"><repeat direction="backward"/></barline></measure>'
  const last = '<measure><barline location="right"><ending number="1" type="stop"/></barline></measure>'
  const xml = cleanHomrPage(page.replace("</part>", first + rest + last + "</part>"))
  expect(measureCount(xml)).toBe(2)
  expect(xml).toContain('<print new-system="yes"/><barline')
  expect(xml).toContain('<ending number="1" type="stop"/><repeat direction="backward"/>')
  expect(measureCount(cleanHomrPage(page.replace("</part>", rest + "</part>")))).toBe(2)
})

it.each(["homr", "openai"])("only queues the reviewed subset with %s", async (source) => {
  const token = crypto.randomUUID()
  const selection = [{ id: "v", pages: ["a", "b"], include: ["b"] }]
  for (const include of [[], ["a", "a"], ["b", "a"], ["foreign"]]) {
    expect((await order({ source, selection: [{ ...selection[0], include }] })).status).toBe(409)
  }
  const { quote } = await (await order({ action: "quote", source, selection, token })).json()
  expect((await order({ source, selection, token, quote })).status).toBe(202)
  expect(f.insert).toHaveBeenCalledWith([
    expect.objectContaining({ pages: ["b"], details: expect.objectContaining({ assigned: ["a", "b"] }) }),
  ])
})
