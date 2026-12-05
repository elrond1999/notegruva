import { afterEach, describe, it, expect } from "vitest"
import { composeFeedbackEmail, sendNoteSetFeedback } from "./note-set-feedback.js"
import { __setMailProviderForTests, type MailMessage } from "./mail.js"

const feedback = {
  noteSetId: "ns_123",
  noteSetTitle: "Gammel <jegermarsj>",
  orgId: "org_123",
  orgName: "Testkorps",
  userName: "Kari Nordmann",
  userEmail: "kari@example.no",
  message: "Klarinett 2 ble lest som Klarinett 3.\nSide 4 mangler.",
}

describe("composeFeedbackEmail", () => {
  it("names the set, the org, the member and links to the set", () => {
    const mail = composeFeedbackEmail(feedback)
    expect(mail.subject).toBe("Tilbakemelding: Gammel <jegermarsj> (Testkorps)")
    expect(mail.text).toContain("Kari Nordmann (kari@example.no)")
    expect(mail.text).toContain("org_123")
    expect(mail.text).toContain("Klarinett 2 ble lest som Klarinett 3.\nSide 4 mangler.")
    expect(mail.text).toContain("/notesett/ns_123")
  })

  it("escapes the title and message in the html and keeps line breaks", () => {
    const { html } = composeFeedbackEmail({ ...feedback, message: "<b>hei</b>\nnei" })
    expect(html).toContain("Gammel &lt;jegermarsj&gt;")
    expect(html).toContain("&lt;b&gt;hei&lt;/b&gt;<br>nei")
    expect(html).not.toContain("<b>hei</b>")
  })

  it("handles a set without a title and a member without a name", () => {
    const { subject, text } = composeFeedbackEmail({ ...feedback, noteSetTitle: null, userName: "" })
    expect(subject).toBe("Tilbakemelding: Uten tittel (Testkorps)")
    expect(text).toContain("kari@example.no har gitt tilbakemelding")
  })
})

describe("sendNoteSetFeedback", () => {
  afterEach(() => __setMailProviderForTests(null))

  it("mails the team with the member as reply-to", async () => {
    const sent: MailMessage[] = []
    __setMailProviderForTests({ name: "test", send: async (m) => void sent.push(m) })
    await sendNoteSetFeedback(feedback)
    expect(sent).toHaveLength(1)
    expect(sent[0].to).toBe("hei@notegruva.no")
    expect(sent[0].replyTo).toBe("kari@example.no")
  })

  it("throws when the send fails", async () => {
    __setMailProviderForTests({
      name: "test",
      send: async () => {
        throw new Error("boom")
      },
    })
    await expect(sendNoteSetFeedback(feedback)).rejects.toThrow("boom")
  })
})
