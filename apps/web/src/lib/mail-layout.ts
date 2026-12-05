/**
 * The branded HTML shell every outbound email is wrapped in: the note logo and
 * the "Notegruva" wordmark on paper, a white card, an optional bronze button.
 * The page is paper because the logo PNG has a paper background.
 *
 * Mail clients ignore stylesheets and web fonts unevenly, so everything is a
 * table with inline styles, and each font stack ends in a system font (Gmail
 * shows Georgia/Arial where Apple Mail loads Fraunces and Inter Tight). The
 * colours are the brand palette from the `brand` skill. The logo is the PNG
 * the marketing site already serves, since clients do not render SVG.
 */

export const MAIL_COLORS = {
  paper: "#faf9f7",
  card: "#ffffff",
  border: "#e4e0d8",
  ink: "#21201c",
  muted: "#6f6a62",
  bronze: "#a18072",
  bronzeText: "#7d5e54",
} as const

const HEADING_FONT = "'Fraunces', Georgia, 'Times New Roman', serif"
export const BODY_FONT = "'Inter Tight', -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"
const LOGO_URL = "https://notegruva.no/logo-512.png"

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

export interface MailLayout {
  /** Shown as the inbox preview line, hidden in the message itself. */
  preheader: string
  /** The big italic heading at the top of the card. */
  heading: string
  /** Trusted HTML for the card body; escape any user text before passing it. */
  bodyHtml: string
  action?: { label: string; url: string }
  appUrl: string
  /** The organization the recipient gets this mail as a member of. */
  orgName: string
}

/** A paragraph in the body style. */
export function mailParagraph(html: string): string {
  return `<p style="margin:0 0 16px;font-family:${BODY_FONT};font-size:15px;line-height:24px;color:${MAIL_COLORS.ink};">${html}</p>`
}

export function renderMailLayout(layout: MailLayout): string {
  const c = MAIL_COLORS
  const action = layout.action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 0;">
<tr><td style="border-radius:6px;background:${c.bronze};">
<a href="${escapeHtml(layout.action.url)}" style="display:inline-block;padding:12px 22px;font-family:${BODY_FONT};font-size:15px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:6px;">${escapeHtml(layout.action.label)}</a>
</td></tr></table>`
    : ""
  const host = layout.appUrl.replace(/^https?:\/\//, "")
  return `<!doctype html>
<html lang="nb">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(layout.heading)}</title>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@1,9..144,500&family=Inter+Tight:wght@400;600&display=swap" rel="stylesheet">
</head>
<body style="margin:0;padding:0;background:${c.paper};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(layout.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${c.paper};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:0 4px 20px;">
<a href="${escapeHtml(layout.appUrl)}" style="text-decoration:none;">
<img src="${LOGO_URL}" width="16" height="16" alt="" style="vertical-align:0;border:0;margin-right:6px;image-rendering:pixelated;">
<span style="font-family:${HEADING_FONT};font-style:italic;font-weight:500;font-size:20px;letter-spacing:-0.01em;color:${c.ink};">Note<span style="color:${c.bronzeText};">gruva</span></span>
</a>
</td></tr>
<tr><td style="background:${c.card};border:1px solid ${c.border};border-radius:10px;padding:32px 32px 28px;">
<h1 style="margin:0 0 16px;font-family:${HEADING_FONT};font-style:italic;font-weight:500;font-size:26px;line-height:32px;color:${c.ink};">${escapeHtml(layout.heading)}</h1>
${layout.bodyHtml}
${action}
</td></tr>
<tr><td style="padding:20px 4px 0;font-family:${BODY_FONT};font-size:12px;line-height:18px;color:${c.muted};">
Du får denne e-posten fordi du er medlem av ${escapeHtml(layout.orgName)} i Notegruva. <a href="${escapeHtml(layout.appUrl)}" style="color:${c.muted};">${escapeHtml(host)}</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`
}
