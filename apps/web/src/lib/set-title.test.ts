import { describe, expect, it } from "vitest"
import { brokenTitle, filenameTitle, setTitleForDisplay } from "./set-title"

describe("set title", () => {
  const pages = ["Example.pdf (side 1)", "Example.pdf (side 2) (del 1)"].map((originalName) => ({
    originalName,
  }))
  it("recovers one shared PDF name without page labels", () => {
    const title = "$00x2pp22mF F"
    expect(setTitleForDisplay({ title, titleManual: false }, pages)).toBe("Example")
    expect(setTitleForDisplay({ title, titleManual: true }, pages)).toBe(title)
  })
  it("replaces an automatically read credit with the filename and keeps a typed title", () => {
    const title = "6 Arthur NEY, 3 op.26"
    const files = [{ originalName: "Valdresmarsj.pdf" }]
    expect(setTitleForDisplay({ title, titleManual: false }, files)).toBe("Valdresmarsj")
    expect(setTitleForDisplay({ title, titleManual: true }, files)).toBe(title)
  })
  it("avoids generic scan names and ambiguous sources", () => {
    expect(filenameTitle([{ originalName: "image.png" }, { originalName: "Scan_0004.jpg" }])).toBeNull()
    expect(filenameTitle([...pages, { originalName: "Another.pdf" }])).toBeNull()
    expect(filenameTitle([...pages, { originalName: "Another.pdf", ignoredAt: new Date() }])).toBe("Example")
  })
  it("keeps legitimate titles", () => {
    for (const title of ["1812", "4′33″", "9 to 5", "Ø", "星", "$100 Blues", "Blink-182"])
      expect(brokenTitle(title)).toBe(false)
  })
})
