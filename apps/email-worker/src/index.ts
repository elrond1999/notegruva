/**
 * Notegruva email ingestion — the Cloudflare Email Worker that receives mail
 * for the ingestion domain and hands it to the app.
 *
 * It is deliberately dumb. It parses the MIME, forwards the envelope
 * addresses, subject and attachments to `POST /api/ingest/email`, and turns
 * that endpoint's verdict into an SMTP answer. Every routing and policy
 * decision — which org an address belongs to, whether the sender is allowed,
 * what counts as a usable attachment — lives in the app, next to the database
 * that holds the answers.
 *
 * Rejections are real SMTP rejections (`setReject`), so a sender who mistypes
 * the address or is not a member gets a bounce in their own inbox rather than
 * silence.
 *
 * Setup: docs/spec.md, *Email ingestion*.
 */
import PostalMime from "postal-mime"
import * as Sentry from "@sentry/cloudflare"
import { consoleSink, createLogger, sentrySink } from "@notegruva/log"

interface Env {
  /** Absolute URL of the app's ingestion endpoint. */
  INGEST_URL: string
  /** Shared secret, matching the app's EMAIL_INGEST_TOKEN. A Worker secret. */
  INGEST_TOKEN: string
  /** Optional override of the accepted message size. */
  MAX_MESSAGE_BYTES?: string
  /**
   * Operational alerting (docs/spec.md). A Worker secret —
   * `wrangler secret put SENTRY_DSN` from apps/email-worker — never a var, so
   * a local `wrangler dev` cannot report into the operator's alerting. Absent
   * means failures are logged to the Cloudflare log and nothing else.
   */
  SENTRY_DSN?: string
  /** Environment name stamped on every event; see wrangler.toml. */
  SENTRY_ENVIRONMENT?: string
}

/**
 * A Worker has no module-scope `env` — it arrives per invocation — so unlike
 * the app (apps/web/src/lib/log.ts) the logger is built per message. It is a
 * couple of object literals; the mail path is not hot.
 *
 * The console sink is the Cloudflare log (`wrangler tail`), which is where the
 * sender's address may appear. What travels to Sentry is only what is passed as
 * context, and that stays non-identifying: the message id and the sender's
 * DOMAIN, never the address itself.
 */
function loggerFor(env: Env) {
  return createLogger(
    "email-worker",
    env.SENTRY_DSN ? [consoleSink(), sentrySink(Sentry)] : [consoleSink()],
  )
}

/** The half of an address that is not personal data. */
function senderDomain(address: string): string {
  return address.split("@").pop() ?? "unknown"
}

/** Cloudflare Email Routing will not deliver a message larger than this, and a
 *  scanned set that big has to go through the web upload anyway. */
const DEFAULT_MAX_BYTES = 25 * 1024 * 1024

/**
 * How much of each body part travels to the app. The app reads the body only
 * to spot share links (Drive, OneDrive, Mail Drop) left behind when the
 * sender's provider swapped out the attachments, so this needs to be generous
 * enough for a real message but never unbounded.
 */
const MAX_BODY_CHARS = 512 * 1024

interface IngestVerdict {
  accepted: boolean
  reason?: string
  noteSetId?: string
}

/**
 * Post the parsed message, retrying once. The app runs on scale-to-zero
 * machines, so the first request of the day can hit a cold start — one retry
 * turns that into a delay instead of a bounce.
 */
async function postToApp(env: Env, form: FormData): Promise<Response> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(env.INGEST_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${env.INGEST_TOKEN}` },
        body: form,
      })
      // 5xx is the app being unwell (cold, deploying); 4xx is a verdict about
      // this message and retrying it would change nothing.
      if (response.status < 500) return response
      lastError = new Error(`HTTP ${response.status}`)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Ingest request failed")
}

const handler = {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    const log = loggerFor(env)
    const messageId = message.headers.get("message-id") ?? ""

    if (!env.INGEST_URL || !env.INGEST_TOKEN) {
      log.error("INGEST_URL/INGEST_TOKEN not configured — refusing mail")
      message.setReject("Notegruva tar ikke imot e-post akkurat nå.")
      return
    }

    const maxBytes = Number(env.MAX_MESSAGE_BYTES) || DEFAULT_MAX_BYTES
    if (message.rawSize > maxBytes) {
      message.setReject(
        `E-posten er for stor (over ${Math.floor(maxBytes / (1024 * 1024))} MB). Last opp store skann i Notegruva i stedet.`,
      )
      return
    }

    let form: FormData
    try {
      // `message.raw` is single-use — buffer it before parsing.
      const raw = await new Response(message.raw).arrayBuffer()
      const parsed = await PostalMime.parse(raw)

      form = new FormData()
      form.set("to", message.to)
      // The envelope sender, not the From: header — the header is trivially
      // spoofed, and this value is what the app's allowlist is checked against.
      form.set("from", message.from)
      form.set("subject", parsed.subject ?? "")
      form.set("messageId", message.headers.get("message-id") ?? "")
      // Both parts: the text alternative carries the link in a cleaner form,
      // but Gmail puts its Drive chip only in the HTML part.
      form.set("text", (parsed.text ?? "").slice(0, MAX_BODY_CHARS))
      form.set("html", (parsed.html ?? "").slice(0, MAX_BODY_CHARS))

      for (const attachment of parsed.attachments) {
        const name = attachment.filename ?? "vedlegg"
        const bytes =
          typeof attachment.content === "string"
            ? new TextEncoder().encode(attachment.content)
            : new Uint8Array(attachment.content)
        form.append(
          "attachment",
          new File([bytes], name, { type: attachment.mimeType || "application/octet-stream" }),
        )
        // Parallel field in the same order — the app uses it to drop inline
        // signature logos. Filenames can repeat, positions can't.
        form.append("disposition", attachment.disposition === "inline" ? "inline" : "attachment")
      }
    } catch (error) {
      log.error("could not parse message", error, {
        messageId,
        senderDomain: senderDomain(message.from),
      })
      message.setReject("Klarte ikke å lese e-posten. Prøv å sende vedleggene på nytt.")
      return
    }

    try {
      const response = await postToApp(env, form)
      if (!response.ok) {
        log.error("ingest rejected the request", undefined, {
          messageId,
          status: response.status,
        })
        message.setReject("Notegruva kunne ikke ta imot e-posten. Prøv igjen senere.")
        return
      }
      const verdict = (await response.json()) as IngestVerdict
      if (!verdict.accepted) {
        message.setReject(verdict.reason ?? "E-posten ble avvist av Notegruva.")
        return
      }
      // Stays a plain console.log: the sender's address is useful in
      // `wrangler tail` and must not travel to a vendor, and a delivery that
      // worked is not news (docs/spec.md — *Operational alerting*).
      console.log(`[email-worker] accepted mail from ${message.from} → ${verdict.noteSetId}`)
    } catch (error) {
      log.error("ingest unreachable", error, { messageId })
      // A transport failure is ours, not the sender's — bounce so the mail is
      // never silently lost, and they can simply send it again.
      message.setReject("Notegruva er ikke tilgjengelig akkurat nå. Prøv igjen senere.")
    }
  },
}

/**
 * `withSentry` initializes the SDK per invocation and wraps the exported
 * handlers — `email()` included, despite what its JSDoc says (it calls
 * `instrumentExportedHandlerEmail`). That is what reports a throw this file
 * does not catch; the explicit `log.error` calls above cover the ones it does.
 * No DSN, no client, and every capture is a silent no-op.
 */
export default Sentry.withSentry(
  (env: Env) =>
    env.SENTRY_DSN
      ? { dsn: env.SENTRY_DSN, environment: env.SENTRY_ENVIRONMENT ?? "production" }
      : undefined,
  handler,
)
