/**
 * "Gi tilbakemelding": a member's free-text feedback on one note set, mailed
 * to the Notegruva team. Nothing is stored, so the mail is the only record;
 * reply-to is the member, so the team answers by replying.
 * See docs/use-cases.md, UC-9.
 */
import { escapeHtml, mailParagraph } from "@/lib/mail-layout"
import { getAppUrl, sendMail } from "@/lib/mail"

/** Who gets the email. `FEEDBACK_NOTIFY_TO` overrides the default. */
export function getFeedbackRecipient(): string {
  return process.env.FEEDBACK_NOTIFY_TO?.trim() || "hei@notegruva.no"
}

export interface NoteSetFeedback {
  noteSetId: string
  noteSetTitle: string | null
  orgId: string
  orgName: string
  userName: string
  userEmail: string
  message: string
}

/** Subject and body. Exported for tests. */
export function composeFeedbackEmail(feedback: NoteSetFeedback): {
  subject: string
  text: string
  html: string
} {
  const title = feedback.noteSetTitle?.trim() || "Uten tittel"
  const who = feedback.userName
    ? `${feedback.userName} (${feedback.userEmail})`
    : feedback.userEmail
  const url = `${getAppUrl()}/notesett/${feedback.noteSetId}`
  const lines = [
    `${who} har gitt tilbakemelding på «${title}».`,
    `Organisasjon: ${feedback.orgName} (${feedback.orgId})`,
  ]
  return {
    subject: `Tilbakemelding: ${title} (${feedback.orgName})`,
    text: [...lines, "", feedback.message, "", url].join("\n"),
    html: [
      ...lines.map((line) => mailParagraph(escapeHtml(line))),
      mailParagraph(escapeHtml(feedback.message).replace(/\r?\n/g, "<br>")),
      mailParagraph(`<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`),
    ].join("\n"),
  }
}

/** Send it. Throws on a failed send: the member must know it did not arrive. */
export async function sendNoteSetFeedback(feedback: NoteSetFeedback): Promise<void> {
  await sendMail({
    to: getFeedbackRecipient(),
    replyTo: feedback.userEmail,
    ...composeFeedbackEmail(feedback),
  })
}
