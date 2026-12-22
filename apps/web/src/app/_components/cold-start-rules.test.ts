import { describe, expect, it } from "vitest"
import { ACTION_HEADER } from "next/dist/client/components/app-router-headers"
import { isServerAction } from "./cold-start-rules"

describe("isServerAction", () => {
  it("knows a server action by the header Next sends with it", () => {
    expect(isServerAction({ method: "POST", headers: { Accept: "text/x-component", [ACTION_HEADER]: "78ec52" } })).toBe(true)
  })

  it("is not a page load, an upload or a poll", () => {
    expect(isServerAction(undefined)).toBe(false)
    expect(isServerAction({ headers: { rsc: "1" } })).toBe(false)
    expect(isServerAction({ method: "POST", body: "x" })).toBe(false)
  })
})
