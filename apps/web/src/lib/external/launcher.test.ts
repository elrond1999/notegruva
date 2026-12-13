import { describe, expect, it } from "vitest"
import { chromiumRefusal } from "./launcher.js"

describe("chromiumRefusal", () => {
  it("lets the sync machine and dev start Chromium", () => {
    expect(chromiumRefusal("sync")).toBeNull()
    expect(chromiumRefusal(undefined)).toBeNull()
    expect(chromiumRefusal("")).toBeNull()
  })

  it("refuses on the web and worker machines", () => {
    expect(chromiumRefusal("web")).toMatch(/only on the sync machine/)
    expect(chromiumRefusal("worker")).toMatch(/only on the sync machine/)
  })
})
