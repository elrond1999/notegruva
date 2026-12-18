import { it, expect } from "vitest"
import { alignRest, consensus } from "./align"
import { measureCount } from "./xml"
function score(n: number) {
  const rest = '<note><rest measure="yes"/><duration>4</duration></note>'
  const pitch = "<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note>"
  return `<score-partwise><part-list><score-part id="p"><part-name>Wind</part-name></score-part></part-list><part id="p"><measure><attributes><measure-style><multiple-rest>${n}</multiple-rest></measure-style></attributes>${rest}</measure>${("<measure>" + rest + "</measure>").repeat(n - 1)}<measure>${pitch}</measure><measure><barline><repeat direction="forward"/></barline>${pitch}</measure><measure>${pitch}<barline><repeat direction="backward"/></barline></measure></part></score-partwise>`
}
it("only shortens empty leading rests when the repeat map and bar count agree", () => {
  const reference = score(4)
  expect(consensus([reference, reference])).toBeUndefined()
  const marks = consensus([reference, reference, reference])!
  const aligned = alignRest(score(6), 7, marks)!
  expect(measureCount(aligned)).toBe(7)
  expect(aligned).toContain("<multiple-rest>4</multiple-rest>")
  expect(alignRest(score(6), 8, marks)).toBeUndefined()
  expect(
    alignRest(score(6).replaceAll("<measure><note>", "<measure><direction/><note>"), 7, marks),
  ).toBeUndefined()
  expect(alignRest(score(6).replace("backward", "forward"), 7, marks)).toBeUndefined()
})
