import { describe, expect, it } from "vitest"
import { marginFingerprints, readStoreOrderNumber } from "./store-order.js"

// Margin lines as Paddle read them on 2026-11-19 (names and emails made up).
describe("readStoreOrderNumber", () => {
  it("reads the number and drops the leading zeros", () => {
    expect(
      readStoreOrderNumber("Ordrenummer 000049457 Kari Nordmann 15. aug. 2025 20:45:30 Lisens til 1 utskrift"),
    ).toBe("49457")
  })

  it("reads a number with one zero less as the same order", () => {
    expect(readStoreOrderNumber("Ordrenummer 00049457 |  D")).toBe("49457")
  })

  it("reads the word with its first letters cut off or misread", () => {
    expect(readStoreOrderNumber("rdrenummer 000049457 Kari Nordmann")).toBe("49457")
    expect(readStoreOrderNumber("renummer 00n049457 Kari Nordmann")).toBe("49457")
    expect(readStoreOrderNumber("drenummer 0n0049457 Kari Nordmann")).toBe("49457")
  })

  it("reads a number glued to the word", () => {
    expect(readStoreOrderNumber("Ordrenummer100105458 Ola Nordmann ola@example.com 20. n0v. 2020")).toBe("100105458")
  })

  it("reads no number where OCR lost the digits", () => {
    expect(readStoreOrderNumber("Urarenummer Uuuu1/239 Kari Nordmann 28. sep. 2U23")).toBeUndefined()
  })

  it("reads nothing in a margin without the line", () => {
    expect(readStoreOrderNumber("S L a lt d tt St S Tat m")).toBeUndefined()
    expect(readStoreOrderNumber("")).toBeUndefined()
    expect(readStoreOrderNumber("e Nordmann Musikk 20. nov. 2020 14.17.13 Lisens til 1 utskrift")).toBeUndefined()
  })
})

describe("marginFingerprints", () => {
  it("reads the order number from a line Paddle cut in two", () => {
    expect(
      marginFingerprints([
        { text: "Ordrenummer", side: "left" },
        { text: "000049457 Kari Nordmann 15. aug. 2025", side: "left" },
      ]),
    ).toEqual(["order:49457"])
  })

  it("reads the right margin when the left one holds no number", () => {
    expect(
      marginFingerprints([
        { text: "S", side: "left" },
        { text: "Ordrenummer 100105458 Ola Nordmann", side: "right" },
      ]),
    ).toEqual(["order:100105458"])
  })

  it("gives nothing for margins without the line", () => {
    expect(marginFingerprints([{ text: "11111 T71", side: "left" }])).toEqual([])
    expect(marginFingerprints([])).toEqual([])
  })
})
