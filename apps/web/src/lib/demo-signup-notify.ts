/**
 * The "someone started a demo" email to the Notegruva team. Sent once per new
 * demo org, so the owner sees who is trying the product and can open the org
 * in the WorkOS dashboard. A failed send is logged and never blocks the user.
 */
import { escapeHtml, mailParagraph } from "@/lib/mail-layout"
import { sendMail } from "@/lib/mail"
import { logger } from "@/lib/log"

const log = logger("mail")

/** Who gets the email. `DEMO_SIGNUP_NOTIFY_TO` overrides the default. */
export function getDemoSignupRecipient(): string {
  return process.env.DEMO_SIGNUP_NOTIFY_TO?.trim() || "hei@notegruva.no"
}

export interface DemoSignup {
  orgId: string
  orgName: string
  userName: string
  userEmail: string
}

/** Subject and body. Exported for tests. */
export function composeDemoSignupEmail(signup: DemoSignup): {
  subject: string
  text: string
  html: string
} {
  const who = signup.userName ? `${signup.userName} (${signup.userEmail})` : signup.userEmail
  const subject = `Ny demo: ${signup.orgName}`
  const lines = [
    `${who} har startet en demo av Notegruva.`,
    `Organisasjon: ${signup.orgName} (${signup.orgId})`,
    "For å gi full tilgang: åpne organisasjonen i WorkOS-dashbordet og sett metadata «plan» til «full».",
  ]
  return {
    subject,
    text: [...lines, "", "https://dashboard.workos.com"].join("\n"),
    html: [
      ...lines.map((line) => mailParagraph(escapeHtml(line))),
      mailParagraph('<a href="https://dashboard.workos.com">dashboard.workos.com</a>'),
    ].join("\n"),
  }
}

export async function notifyDemoSignup(signup: DemoSignup): Promise<void> {
  try {
    await sendMail({ to: getDemoSignupRecipient(), ...composeDemoSignupEmail(signup) })
  } catch (err) {
    log.error("demo signup notification failed", err, { orgId: signup.orgId })
  }
}
