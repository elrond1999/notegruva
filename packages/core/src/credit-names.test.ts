import { expect, it } from "vitest"
import { cleanCreditNames } from "./credit-names.js"

it("drops OCR punctuation in or after a name", () => {
  expect(cleanCreditNames(["VICTOR LOPEZ", ")", ";"])).toEqual(["VICTOR LOPEZ"])
  expect(cleanCreditNames(["VICTOR LOPEZ, )"])).toEqual(["VICTOR LOPEZ"])
})
it("preserves legitimate punctuation", () => {
  const names = ["B. J. Thomas", "O’Connor", "Bjørn (Benny)", "P!nk", "Earth, Wind & Fire"]
  expect(cleanCreditNames(names)).toEqual(names)
})
