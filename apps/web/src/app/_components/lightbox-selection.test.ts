import { describe, expect, it } from "vitest"
import { isSelectKey, selectedCountText } from "./lightbox-selection"

const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...mods,
})

describe("isSelectKey", () => {
  it("ticks on Space", () => {
    expect(isSelectKey(key(" "))).toBe(true)
  })

  it("leaves other keys alone, X too (one key ticks, the one on the button)", () => {
    for (const k of ["x", "Enter", "n", "i", "a", "ArrowRight", "Escape"]) expect(isSelectKey(key(k))).toBe(false)
  })

  it("is not a tick with Cmd, Ctrl or Alt held", () => {
    expect(isSelectKey(key(" ", { metaKey: true }))).toBe(false)
    expect(isSelectKey(key(" ", { ctrlKey: true }))).toBe(false)
    expect(isSelectKey(key(" ", { altKey: true }))).toBe(false)
  })
})

describe("selectedCountText", () => {
  it("counts the ticked pages", () => {
    expect(selectedCountText(3)).toBe("3 valgt")
  })
})
