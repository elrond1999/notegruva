/**
 * Recognising notes that arrived as a *share link* instead of an attachment.
 *
 * Every mail provider silently swaps large attachments for a link to its own
 * cloud once the message would exceed the sending limit — Gmail uploads to
 * Drive, Outlook to OneDrive, Apple Mail to iCloud Mail Drop. The sender
 * believes they attached the scans; what actually arrives is a message with
 * zero attachments and a link in the body. Without this module the delivery
 * log said "Fant ingen noter i e-posten", which is both wrong and unhelpful:
 * the notes *were* sent, and the fix is not "attach them again".
 *
 * We deliberately do **not** fetch these links. It cannot be made to work
 * reliably, and a channel that works only sometimes is worse than one whose
 * limits are stated plainly:
 *
 *  - Google's own documentation is explicit that for Workspace senders "only
 *    people with a Google Account can see Google Drive files you attach in
 *    Gmail" — which overrides link sharing, and our inbox is not a Google
 *    account. For consumer Gmail it depends on a choice the sender makes in
 *    the send dialog, which we cannot see.
 *  - iCloud Mail Drop and Proton Drive links are decrypted in the browser
 *    (Proton keeps the key in the URL fragment, which never reaches a server),
 *    so no server-side fetch is possible even in principle.
 *  - The rest (WeTransfer, Filemail, Smash …) are JavaScript landing pages
 *    that would need a bespoke scraper each, breaking on every redesign.
 *
 * So the job here is to name what happened accurately and hand the director
 * the link. See `.claude/skills/email-share-links/` for the per-vendor detail.
 */

export type ShareLinkProvider =
  | "google-drive"
  | "google-photos"
  | "onedrive"
  | "icloud-mail-drop"
  | "proton-drive"
  | "dropbox"
  | "wetransfer"
  | "filemail"
  | "smash"
  | "jumpshare"
  | "zoho"
  | "box"
  | "mega"
  | "gmx"
  | "filesender"

/** One share link found in a message body. */
export interface ShareLink {
  provider: ShareLinkProvider
  /** What the provider is called to a Norwegian reader. */
  providerName: string
  url: string
}

interface ProviderRule {
  provider: ShareLinkProvider
  name: string
  /** Matched against the lowercased hostname. */
  host: RegExp
  /** Extra path test, for hosts that also serve ordinary links. */
  path?: RegExp
}

/**
 * Host patterns, most specific first. Only hosts whose whole purpose is
 * handing over a file — a generic "any link in the body" rule would flag every
 * signature and unsubscribe footer.
 */
const RULES: ProviderRule[] = [
  // Gmail's automatic swap above 25 MB. `drive.usercontent.google.com` is the
  // direct-download host the Drive page itself redirects to.
  { provider: "google-drive", name: "Google Drive", host: /^drive(\.usercontent)?\.google\.com$/ },
  // Only Drive-backed docs links, not a link to some public Google page.
  { provider: "google-drive", name: "Google Drive", host: /^docs\.google\.com$/, path: /\/d\// },
  { provider: "google-photos", name: "Google Photos", host: /^photos\.(app\.goo\.gl|google\.com)$/ },
  // Outlook / Microsoft 365 cloud attachments: the short link, the consumer
  // host, and the tenant host whose share paths look like /:b:/g/personal/…
  { provider: "onedrive", name: "OneDrive", host: /^1drv\.ms$/ },
  { provider: "onedrive", name: "OneDrive", host: /^onedrive\.live\.com$/ },
  { provider: "onedrive", name: "OneDrive", host: /(^|\.)sharepoint\.com$/, path: /\/:[a-z]:\/|\/personal\// },
  // Apple Mail Drop: the wrapper page, and the signed content host it wraps.
  { provider: "icloud-mail-drop", name: "iCloud Mail Drop", host: /^(www\.)?icloud\.com$/, path: /^\/attachment/ },
  { provider: "icloud-mail-drop", name: "iCloud Mail Drop", host: /^cvws\.icloud-content\.com$/ },
  { provider: "proton-drive", name: "Proton Drive", host: /^drive\.proton\.me$/ },
  { provider: "dropbox", name: "Dropbox", host: /(^|\.)dropbox\.com$/, path: /\/(s|scl|sh)\// },
  { provider: "wetransfer", name: "WeTransfer", host: /(^|\.)wetransfer\.com$|^we\.tl$/ },
  { provider: "filemail", name: "Filemail", host: /(^|\.)filemail\.com$/ },
  { provider: "smash", name: "Smash", host: /(^|\.)fromsmash\.com$/ },
  { provider: "jumpshare", name: "Jumpshare", host: /(^|\.)jumpshare\.com$|^jmp\.sh$/ },
  { provider: "zoho", name: "Zoho", host: /(^|\.)zohoexternal\.com$|^download\.zoho\.com$/ },
  { provider: "box", name: "Box", host: /(^|\.)box\.com$/, path: /\/s\// },
  { provider: "mega", name: "MEGA", host: /^mega\.(nz|io)$/ },
  { provider: "gmx", name: "GMX Cloud", host: /^share\.(gmx\.(net|com)|web\.de)$/ },
  // Norwegian research/education network's file transfer service.
  { provider: "filesender", name: "FileSender", host: /^filesender\.(sikt\.no|uninett\.no)$/ },
]

/** Never let a pathological body turn into an unbounded list. */
const MAX_LINKS = 20

/** Bodies are capped before they reach us, but never trust that. */
const MAX_BODY_CHARS = 512 * 1024

const URL_PATTERN = /https?:\/\/[^\s"'<>)\]]+/gi

/** Trailing punctuation belongs to the sentence, not the URL. */
function trimUrl(raw: string): string {
  return raw.replace(/[.,;:!?]+$/, "").replace(/&amp;/g, "&")
}

function classify(url: string): ProviderRule | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const host = parsed.hostname.toLowerCase()
  return (
    RULES.find((rule) => rule.host.test(host) && (!rule.path || rule.path.test(parsed.pathname))) ??
    null
  )
}

/**
 * Find the share links in a message body. Both parts are scanned: the plain
 * text alternative usually carries the same link in a cleaner form, but Gmail
 * puts its Drive chip only in the HTML part.
 */
export function findShareLinks(text: string | null, html: string | null): ShareLink[] {
  const body = `${(text ?? "").slice(0, MAX_BODY_CHARS)}\n${(html ?? "").slice(0, MAX_BODY_CHARS)}`
  const found: ShareLink[] = []
  const seen = new Set<string>()

  for (const match of body.matchAll(URL_PATTERN)) {
    const url = trimUrl(match[0])
    if (seen.has(url)) continue
    const rule = classify(url)
    if (!rule) continue
    seen.add(url)
    found.push({ provider: rule.provider, providerName: rule.name, url })
    if (found.length >= MAX_LINKS) break
  }
  return found
}

/** Narrow unknown JSON from the delivery row back into ShareLink[]. */
export function parseShareLinks(value: unknown): ShareLink[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is ShareLink => {
    if (entry === null || typeof entry !== "object") return false
    const link = entry as Record<string, unknown>
    return (
      typeof link.provider === "string" &&
      typeof link.providerName === "string" &&
      typeof link.url === "string"
    )
  })
}

/**
 * The bounce text for a message whose notes came as links. It has to answer
 * the sender's real question — "I did attach them, why was it refused?" — so
 * it names the provider, says plainly that we cannot fetch from it, and gives
 * the two ways forward.
 */
export function describeShareLinks(links: ShareLink[]): string {
  const names = [...new Set(links.map((l) => l.providerName))]
  const provider = names.length === 1 ? names[0] : names.join(" og ")
  return (
    `Notene ble sendt som en delingslenke til ${provider}, ikke som vedlegg. ` +
    "Det skjer automatisk når vedleggene er for store for e-post. " +
    "Notegruva kan ikke hente filer fra en slik lenke — last dem ned selv og " +
    "last dem opp i Notegruva, eller send dem på e-post igjen fordelt på flere " +
    "e-poster så hver av dem blir under ca. 18 MB."
  )
}
