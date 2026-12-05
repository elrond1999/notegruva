import { describe, it, expect } from "vitest"
import { inboxAddress, inboxTokenFromAddress } from "./org-inbox.js"

describe("inboxAddress", () => {
  it("puts the token in the +tag of the shared mailbox", () => {
    // One static Cloudflare rule routes the mailbox; the tag picks the org.
    expect(inboxAddress("k7m2q9x4hjcp")).toBe("noter+k7m2q9x4hjcp@post.notegruva.no")
  })

  it("round-trips through the address parser", () => {
    expect(inboxTokenFromAddress(inboxAddress("k7m2q9x4hjcp"))).toBe("k7m2q9x4hjcp")
  })
})

describe("inboxTokenFromAddress", () => {
  it("takes the tag, not the mailbox", () => {
    expect(inboxTokenFromAddress("noter+k7m2q9x4hjcp@post.notegruva.no")).toBe("k7m2q9x4hjcp")
  })

  // SMTP local parts are case-insensitive in practice, so a mixed-case copy of
  // the address must still resolve to the same org.
  it("lowercases the token", () => {
    expect(inboxTokenFromAddress("Noter+K7M2Q9X4HJCP@post.notegruva.no")).toBe("k7m2q9x4hjcp")
  })

  it("ignores what the mailbox label is", () => {
    // The Cloudflare rule decides what reaches us; re-checking the label here
    // would only let a renamed mailbox break routing silently.
    expect(inboxTokenFromAddress("annet+k7m2q9x4hjcp@post.notegruva.no")).toBe("k7m2q9x4hjcp")
  })

  it("treats everything after the first + as the tag", () => {
    // A token contains no '+', so a malformed tag just fails the org lookup
    // rather than being silently truncated to something that might resolve.
    expect(inboxTokenFromAddress("noter+abc+def@post.notegruva.no")).toBe("abc+def")
  })

  it("returns null when there is no tag to identify an org", () => {
    expect(inboxTokenFromAddress("noter@post.notegruva.no")).toBeNull()
    expect(inboxTokenFromAddress("noter+@post.notegruva.no")).toBeNull()
  })

  it("returns null for anything that isn't an address with a local part", () => {
    expect(inboxTokenFromAddress("post.notegruva.no")).toBeNull()
    expect(inboxTokenFromAddress("@post.notegruva.no")).toBeNull()
  })
})
