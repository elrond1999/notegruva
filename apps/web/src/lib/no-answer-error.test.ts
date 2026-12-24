import { describe, expect, it } from "vitest"
import { isNoAnswerError, isRedirectAnswer } from "./no-answer-error"

const withField = (err: Error, field: string, value: string) => Object.defineProperty(err, field, { value, enumerable: false })

describe("isNoAnswerError", () => {
  it.each(["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.", "network error"])(
    "is one when the browser says %s",
    (message) => expect(isNoAnswerError(new TypeError(message))).toBe(true),
  )

  it("is one when the answer did not come from the app, whatever its text", () => {
    // Next's own error for a 502 from the proxy, with and without a text body.
    const generic = withField(new Error("An unexpected response was received from the server."), "__NEXT_ERROR_CODE", "E394")
    const text = withField(new Error("no healthy upstream"), "__NEXT_ERROR_CODE", "E394")
    expect(isNoAnswerError(generic)).toBe(true)
    expect(isNoAnswerError(text)).toBe(true)
  })

  it("is one when the answer stopped half way", () => {
    expect(isNoAnswerError(new Error("Connection closed."))).toBe(true)
  })

  it("is not one when the app itself said no", () => {
    const thrown = Object.assign(new Error("An error occurred in the Server Components render."), { digest: "123" })
    expect(isNoAnswerError(thrown)).toBe(false)
    expect(isNoAnswerError(new Error("Fant ikke notesettet"))).toBe(false)
    expect(isNoAnswerError(withField(new Error("Server Action was not found"), "__NEXT_ERROR_CODE", "E715"))).toBe(false)
    expect(isNoAnswerError("Failed to fetch")).toBe(false)
  })
})

describe("isRedirectAnswer", () => {
  it("knows Next's redirect from other errors", () => {
    expect(isRedirectAnswer(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/filer;307;" }))).toBe(true)
    expect(isRedirectAnswer(Object.assign(new Error("x"), { digest: "123" }))).toBe(false)
    expect(isRedirectAnswer(new Error("NEXT_REDIRECT"))).toBe(false)
  })
})
