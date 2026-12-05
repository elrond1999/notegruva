import { describe, expect, it } from "vitest"
import { keyDirection, type DirectionKeyEvent } from "./direction-keys"

const press = (key: string, held: Partial<DirectionKeyEvent> = {}): DirectionKeyEvent => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...held,
})

describe("keyDirection", () => {
  it("reads the arrows", () => {
    expect(keyDirection(press("ArrowLeft"))).toBe("left")
    expect(keyDirection(press("ArrowRight"))).toBe("right")
    expect(keyDirection(press("ArrowUp"))).toBe("up")
    expect(keyDirection(press("ArrowDown"))).toBe("down")
  })

  it("reads W A S D like the arrows, in either case", () => {
    expect(keyDirection(press("w"))).toBe("up")
    expect(keyDirection(press("a"))).toBe("left")
    expect(keyDirection(press("s"))).toBe("down")
    expect(keyDirection(press("d"))).toBe("right")
    // Shift or Caps Lock.
    expect(keyDirection(press("W"))).toBe("up")
    expect(keyDirection(press("D"))).toBe("right")
  })

  it("leaves a letter held with Cmd, Ctrl or Alt to the browser and the page", () => {
    expect(keyDirection(press("a", { metaKey: true }))).toBeNull()
    expect(keyDirection(press("w", { ctrlKey: true }))).toBeNull()
    expect(keyDirection(press("s", { altKey: true }))).toBeNull()
    // An arrow still moves.
    expect(keyDirection(press("ArrowLeft", { metaKey: true }))).toBe("left")
  })

  it("can leave the letters out, for where they may be typed into a search", () => {
    expect(keyDirection(press("d"), { letters: false })).toBeNull()
    expect(keyDirection(press("ArrowRight"), { letters: false })).toBe("right")
  })

  it("is null for every other key", () => {
    expect(keyDirection(press("Enter"))).toBeNull()
    expect(keyDirection(press("n"))).toBeNull()
    expect(keyDirection(press(" "))).toBeNull()
  })
})
