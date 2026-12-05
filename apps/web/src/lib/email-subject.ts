/**
 * Email subject → note-set seed title.
 *
 * A subject is a *hint*, not a source of truth: the analyze stage extracts the
 * real title from the cover/overview OCR. So this is deliberately conservative
 * — anything that doesn't look like a song name becomes `null`, which leaves
 * the set untitled and lets the pipeline name it. A wrong title is worse than
 * no title, because the director has to notice and undo it.
 */

/** Reply/forward markers, including the Norwegian ones (SV:, VS:, Vs:). */
const PREFIX_PATTERN = /^\s*(re|sv|vs|fw|fwd|vb|aw|antw|tr)\s*(\[\d+\])?\s*:\s*/i

/**
 * Subjects a device or mail client generated on the sender's behalf. These are
 * about the *transport*, never about the music, and scanners send them on every
 * job — so they'd otherwise title every emailed set "Scanned from HP OfficeJet".
 */
const AUTOMATIC_SUBJECTS = [
  /^scan(ned)?\b/i,
  /^skann(et|ing)?\b/i,
  /^attached image/i,
  /^vedlagt bilde/i,
  /^image\s*\d*$/i,
  /^bilde\s*\d*$/i,
  /^document\s*\d*$/i,
  /^dokument\s*\d*$/i,
  /^(img|dsc|pxl)[-_]?\d+/i,
  /^(no subject|uten emne|\(none\))$/i,
  /^sent from my /i,
  /^fra min /i,
]

/**
 * The title to seed a note set with, or null to leave it untitled. Strips
 * stacked reply/forward prefixes ("Fwd: SV: …") and rejects device-generated
 * subjects.
 */
export function titleFromSubject(subject: string | null | undefined): string | null {
  if (!subject) return null

  // Stacked prefixes are common on forwarded scans ("Fwd: SV: Marsj").
  let text = subject.replace(/\s+/g, " ").trim()
  let stripped = true
  while (stripped) {
    const next = text.replace(PREFIX_PATTERN, "")
    stripped = next !== text
    text = next.trim()
  }

  if (text.length === 0) return null
  if (AUTOMATIC_SUBJECTS.some((pattern) => pattern.test(text))) return null
  // A subject long enough to be a sentence is a message, not a song name.
  if (text.length > 120) return null
  return text
}
