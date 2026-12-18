import { DOMParser } from "@xmldom/xmldom"
import { expect, it } from "vitest"
import { prepareNotation, musicFont } from "./notation"

const eighth = "<note><duration>1</duration><type>eighth</type></note>"
function render(content: string, count = 4, unit = 4) {
  const xml = `<score-partwise><part><measure><attributes><divisions>2</divisions><time><beats>${count}</beats><beat-type>${unit}</beat-type></time></attributes>${content}</measure></part></score-partwise>`
  const doc = new DOMParser().parseFromString(xml, "application/xml")
  prepareNotation(doc as unknown as Document)
  return (tag: string) => Array.from(doc.getElementsByTagName(tag))
}
it("groups eighths by pulse in simple and compound time", () => {
  expect(render(eighth.repeat(4))("beam").map((n) => n.textContent)).toEqual(["begin", "end", "begin", "end"])
  expect(render(eighth.repeat(6), 6, 8)("beam").map((n) => n.textContent)).toEqual([
    "begin",
    "continue",
    "end",
    "begin",
    "continue",
    "end",
  ])
})
it("preserves explicit beams and never bridges rests or voices", () => {
  for (const middle of ["<backup/>", "<note><rest/><duration>1</duration></note>", "<forward/>"])
    expect(render(eighth + middle + eighth)("beam")).toHaveLength(0)
  expect(render(eighth.replace("</note>", "<beam>begin</beam></note>") + eighth)("beam")).toHaveLength(1)
  expect(render(eighth + eighth.replace("<note>", "<note><voice>2</voice>"))("beam")).toHaveLength(0)
})
it("draws sound-only ties once, leaving legato and unmarked notes alone", () => {
  const get = render(
    '<note><tie type="start"/><notations><slur type="start"/></notations></note><note><tie type="stop"/><notations><tied type="stop"/><slur type="stop"/></notations></note>' +
      eighth,
  )
  expect(get("tied").map((n) => n.getAttribute("type"))).toEqual(["start", "stop"])
  expect(get("slur")).toHaveLength(2)
})
it("discards arbitrary styles and remote fonts", () => {
  expect(musicFont("@font-face { font-family: 'Leipzig'; src: url(https://example.com/font) }")).toBe("")
  expect(
    musicFont(
      "@font-face { font-family: 'Leipzig'; src: url(data:application/font-woff2;charset=utf-8;base64,d09GMgAA) format('woff2'); } body{display:none}",
    ),
  ).not.toContain("body")
})
it("ends the previous tie before starting another on the same note", () => {
  const result = render(
    '<note><tie type="start"/><tie type="stop"/><notations><tied type="start"/><tied type="stop"/></notations></note>',
  )
  for (const type of ["tie", "tied"])
    expect(result(type).map((t) => t.getAttribute("type"))).toEqual(["stop", "start"])
})
it("ignores orphan tremolo marks on the display copy", () => {
  const note = (type: string) =>
    eighth.replace(
      "</note>",
      `<notations><ornaments><tremolo type="${type}">3</tremolo></ornaments></notations></note>`,
    )
  expect(
    render(note("stop") + note("start") + note("stop") + note("start"))("tremolo").map((t) =>
      t.getAttribute("type"),
    ),
  ).toEqual(["start", "stop"])
  expect(render(note("start") + eighth + note("stop"))("tremolo")).toHaveLength(0)
})
