/**
 * The email ingestion channel's addressing: one unique inbound address per
 * organization.
 *
 * The address is `<mailbox>+<token>@<EMAIL_INGEST_DOMAIN>`. The token is the
 * only thing that maps an incoming message to an org — mail carries no session
 * — so it is generated unguessable (`createInboxToken`) and can be rotated.
 * Sender identity is checked separately against the org's WorkOS members; the
 * token decides *which* org, the allowlist decides *whether* the mail is let in.
 *
 * **Why the token is a `+tag` and not the whole local part.** Cloudflare's
 * catch-all rule exists only at the *zone apex*; there is no per-subdomain
 * catch-all. A catch-all would therefore also swallow mail to the apex
 * `notegruva.no`, which is a live mailbox domain (real forwarding rules, unknown
 * addresses currently dropped) — unacceptable. But Email Routing implements
 * RFC 5233 subaddressing: mail to `user+detail@` is matched by the `user@` rule,
 * and "the +detail part does not affect rule matching, but it is preserved in
 * message.to". So one static literal rule for `<mailbox>@<domain>` routes every
 * org's mail to the Worker, while the apex is untouched and the app needs no
 * Cloudflare API access to mint an address. See docs/spec.md, *Email ingestion*.
 */
import { db } from "@/db/index"
import { orgInboxes } from "@/db/schema"
import { eq } from "drizzle-orm"
import { createInboxToken } from "@/lib/ids"

/** Domain the inbound MX + Email Worker are configured for. */
export function getInboxDomain(): string {
  return process.env.EMAIL_INGEST_DOMAIN?.trim() || "post.notegruva.no"
}

/** Local part of the single Email Routing rule every org's mail arrives on.
 *  Changing it means changing the Cloudflare rule too, and invalidates every
 *  address already handed out. */
export function getInboxMailbox(): string {
  return process.env.EMAIL_INGEST_MAILBOX?.trim() || "noter"
}

/** Full address for a token, as shown in the UI and typed into a scanner. */
export function inboxAddress(token: string): string {
  return `${getInboxMailbox()}+${token}@${getInboxDomain()}`
}

/**
 * The org's inbound address token, created on first use. Called from the
 * settings page, so an org gets its address simply by looking for it — there is
 * no separate provisioning step.
 */
export async function getOrCreateInboxToken(orgId: string): Promise<string> {
  const existing = await db.query.orgInboxes.findFirst({
    where: eq(orgInboxes.orgId, orgId),
    columns: { token: true },
  })
  if (existing) return existing.token

  const token = createInboxToken()
  // Two concurrent first-views of the settings page would otherwise both
  // insert; the first one wins and the second re-reads its token.
  await db.insert(orgInboxes).values({ orgId, token }).onConflictDoNothing()
  const row = await db.query.orgInboxes.findFirst({
    where: eq(orgInboxes.orgId, orgId),
    columns: { token: true },
  })
  return row?.token ?? token
}

/**
 * Issue a new token for the org, invalidating the old address immediately.
 * Mail to the previous address is then unroutable and bounces — which is the
 * point: rotation is what the director does when an address has leaked.
 */
export async function rotateInboxToken(orgId: string): Promise<string> {
  const token = createInboxToken()
  await db
    .insert(orgInboxes)
    .values({ orgId, token })
    .onConflictDoUpdate({
      target: orgInboxes.orgId,
      set: { token, rotatedAt: new Date() },
    })
  return token
}

/**
 * Reverse lookup for the ingestion endpoint: the org an inbound address
 * belongs to, or null when the local part matches no live token (a guess, a
 * rotated-away address, or mail to some other name on the domain).
 */
export async function resolveOrgByInboxToken(token: string): Promise<string | null> {
  const row = await db.query.orgInboxes.findFirst({
    where: eq(orgInboxes.token, token.toLowerCase()),
    columns: { orgId: true },
  })
  return row?.orgId ?? null
}

/**
 * The org token carried in a recipient address's `+tag`, lowercased.
 *
 * The mailbox part before the `+` is deliberately not validated: the Cloudflare
 * rule is what decides whether mail reaches us at all, so re-checking the label
 * here would only add a way for a renamed mailbox to break routing silently.
 * Everything after the first `+` is the tag (RFC 5233); a token contains no
 * `+`, so a malformed tag simply fails the org lookup.
 */
export function inboxTokenFromAddress(address: string): string | null {
  const at = address.lastIndexOf("@")
  if (at <= 0) return null
  const local = address.slice(0, at).toLowerCase()
  const plus = local.indexOf("+")
  if (plus < 0) return null
  const token = local.slice(plus + 1)
  return token.length > 0 ? token : null
}
