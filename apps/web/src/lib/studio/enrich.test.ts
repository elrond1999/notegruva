import { it, expect } from "vitest"
import { enrich, readMarks, outline } from "./enrich"
const xml =
  '<score-partwise><part-list><score-part id="P1"><part-name>Drums</part-name></score-part></part-list><part id="P1">' +
  [1, 2]
    .map(
      (i) =>
        '<measure number="' +
        i +
        '"><note><rest/><duration>1</duration></note><note><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration></note></measure>',
    )
    .join("") +
  "</part></score-partwise>"
it("maps a second-page cue and accepts only safe markings on existing attacks", () => {
  const result = enrich(
    xml,
    [
      {
        offset: 1,
        length: 1,
        marks: [
          [1, 2, "dynamic", "mf"],
          [1, 1, "instrument", "Cowbell"],
          [1, 2, "instrument", "Siren Whistle"],
          [1, 2, "articulation", "accent"],
          [1, 2, "articulation", "script"],
          [2, 2, "instrument", "Cowbell"],
        ],
      },
    ],
    true,
  )
  expect(outline(result)).toBe(outline(xml))
  expect(result).toContain("<midi-unpitched>72</midi-unpitched>")
  expect(result).toContain("<accent/>")
  expect(result).toContain("<mf/>")
  expect(result).not.toMatch(/Cowbell|script/)
  expect(result.match(/<instrument id/g)).toHaveLength(1)
})
it("rejects unusable responses and drum changes on winds", () => {
  expect(() => readMarks('{"foo":1}')).toThrow()
  expect(() =>
    enrich(xml, [{ offset: 0, length: 2, marks: [[1, 2, "instrument", "Cowbell"]] }], false),
  ).toThrow("empty")
})
