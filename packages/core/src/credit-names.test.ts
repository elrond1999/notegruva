import { expect, it } from "vitest"
import { cleanCreditNames, cleanOcrCreditNames } from "./credit-names.js"

it("drops OCR punctuation in or after a name", () => {
  expect(cleanCreditNames(["VICTOR LOPEZ", ")", ";"])).toEqual(["VICTOR LOPEZ"])
  expect(cleanCreditNames(["VICTOR LOPEZ, )"])).toEqual(["VICTOR LOPEZ"])
})
it("preserves legitimate punctuation", () => {
  const names = ["B. J. Thomas", "O’Connor", "Bjørn (Benny)", "P!nk", "Earth, Wind & Fire"]
  expect(cleanCreditNames(names)).toEqual(names)
})

it("removes OCR credit labels and separators without changing the name", () => {
  const names = [" Arr. ; Rolf Letting ", "Arr. : INGE SUNDE", "arranged by: O’Connor", "Arr.", "B. J. Thomas"]
  expect(cleanOcrCreditNames(names)).toEqual(["Rolf Letting", "INGE SUNDE", "O’Connor", "B. J. Thomas"])
  expect(cleanCreditNames(["Arr. : INGE SUNDE"])).toEqual(["Arr. : INGE SUNDE"])
})
