import { describe, it, expect } from "vitest"
import { composeDemoSignupEmail } from "./demo-signup-notify.js"

describe("composeDemoSignupEmail", () => {
  const signup = {
    orgId: "org_123",
    orgName: "Testkorps <3",
    userName: "Kari Nordmann",
    userEmail: "kari@example.no",
  }

  it("names the org, the user and how to open the org", () => {
    const mail = composeDemoSignupEmail(signup)
    expect(mail.subject).toBe("Ny demo: Testkorps <3")
    expect(mail.text).toContain("Kari Nordmann (kari@example.no)")
    expect(mail.text).toContain("org_123")
    expect(mail.text).toContain("«plan» til «full»")
  })

  it("escapes the org name in the html", () => {
    const { html } = composeDemoSignupEmail(signup)
    expect(html).toContain("Testkorps &lt;3")
    expect(html).not.toContain("Testkorps <3")
  })

  it("falls back to the email when the user has no name", () => {
    const { text } = composeDemoSignupEmail({ ...signup, userName: "" })
    expect(text).toContain("kari@example.no har startet en demo")
  })
})
