import { describe, expect, it } from "vitest"
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error"
import { errorMessage, STALE_TAB_MESSAGE } from "./error-message"

describe("errorMessage", () => {
  it("asks for a reload when the server no longer has the action", () => {
    const err = new UnrecognizedActionError('Server Action "78ec52" was not found on the server.')
    expect(errorMessage(err, "Kunne ikke lagre")).toBe(STALE_TAB_MESSAGE)
  })

  it("keeps the message of any other error", () => {
    expect(errorMessage(new Error("Siden finnes ikke"), "Kunne ikke lagre")).toBe("Siden finnes ikke")
  })

  it("falls back when the server hid the message, as it does in production", () => {
    const hidden = new Error(
      "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.",
    )
    expect(errorMessage(hidden, "Kunne ikke lagre")).toBe("Kunne ikke lagre")
  })

  it("falls back when the thrown value is not an Error", () => {
    expect(errorMessage("nope", "Kunne ikke lagre")).toBe("Kunne ikke lagre")
  })
})
