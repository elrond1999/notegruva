import { expect, it } from "vitest"
import { hasReadableText } from "./index.js"

it("does not turn a blurred sheet on the strength of OCR noise", () => {
  const noise = [{ text: "rrreecry", mean: 0.36 }, { text: "  ", mean: 0.98 }]
  expect(hasReadableText(noise)).toBe(false)
  expect(hasReadableText([...noise, { text: "Horn", mean: 0.87 }])).toBe(true)
})
