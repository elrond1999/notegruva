/**
 * Outbound email: the one function the app sends mail through.
 *
 * The provider sits behind `MailProvider` so it can be swapped without
 * touching callers. Today it is Cloudflare Email Sending over REST, because
 * the mail domain already lives on Cloudflare. Without credentials (local dev,
 * CI) the message is only logged, so a developer's machine never mails a real
 * member. See docs/spec.md, *Outbound email*.
 */
import { logger } from "@/lib/log"

const log = logger("mail")

export interface MailMessage {
  /** One recipient per message, so members never see each other's address. */
  to: string
  subject: string
  text: string
  html: string
  /** Where a reply goes, when not back to the sender address. */
  replyTo?: string
}

export interface MailProvider {
  name: string
  send(message: MailMessage, from: string): Promise<void>
}

/** Cloudflare Email Sending REST API. Field names are snake_case and `from`
 *  is `{ address, name }`, unlike the Workers binding. */
function cloudflareProvider(accountId: string, token: string): MailProvider {
  return {
    name: "cloudflare",
    async send(message, from) {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/email/sending/send`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            from: parseAddress(from),
            to: message.to,
            subject: message.subject,
            text: message.text,
            html: message.html,
            ...(message.replyTo ? { reply_to: message.replyTo } : {}),
          }),
        },
      )
      if (!response.ok) {
        const body = await response.text().catch(() => "")
        throw new Error(`Cloudflare Email Sending answered ${response.status}: ${body.slice(0, 500)}`)
      }
    },
  }
}

/** `Name <address>` → `{ name, address }`; a bare address has no name. */
export function parseAddress(value: string): { address: string; name?: string } {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(value)
  if (!match) return { address: value.trim() }
  return match[1] ? { address: match[2].trim(), name: match[1] } : { address: match[2].trim() }
}

let override: MailProvider | null = null

/** Test seam: replace the provider (null restores the env-selected one). */
export function __setMailProviderForTests(provider: MailProvider | null): void {
  override = provider
}

function getProvider(): MailProvider | null {
  if (override) return override
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
  const token = process.env.CLOUDFLARE_EMAIL_API_TOKEN?.trim()
  return accountId && token ? cloudflareProvider(accountId, token) : null
}

export function getMailFrom(): string {
  return process.env.MAIL_FROM?.trim() || "Notegruva <varsel@notegruva.no>"
}

/** Base URL for links in outbound mail. */
export function getAppUrl(): string {
  return (process.env.APP_URL?.trim() || "https://app.notegruva.no").replace(/\/+$/, "")
}

/**
 * Send one message. Throws on a provider error so the caller decides whether a
 * failed send matters; with no provider configured it logs and returns.
 */
export async function sendMail(message: MailMessage): Promise<void> {
  const provider = getProvider()
  if (!provider) {
    log.info("no mail provider configured, not sending", { subject: message.subject })
    return
  }
  await provider.send(message, getMailFrom())
}
