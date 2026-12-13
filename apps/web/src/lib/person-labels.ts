/**
 * Pure helpers for the person's own pages (`/profil`, `/invitasjoner`, UC-7b).
 * No I/O, so the views can use them in the browser.
 */

/** Longest first or last name we save. */
export const MAX_NAME_LENGTH = 100

/** A name as typed, ready to save: trimmed, inner runs of spaces made one,
 *  cut to {@link MAX_NAME_LENGTH}. */
export function cleanName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH).trim()
}

/** The WorkOS role slug in plain Norwegian. `admin` is the director role; the
 *  copy says administrator, since who runs Notegruva is not always the conductor. */
export function roleLabel(roleSlug: string): string {
  return roleSlug === "admin" ? "Administrator" : "Medlem"
}

/** When an invitation runs out, as a short line: "Gjelder til 20. desember". */
export function expiresLabel(expiresAt: string): string {
  const date = new Intl.DateTimeFormat("nb-NO", {
    timeZone: "Europe/Oslo",
    day: "numeric",
    month: "long",
  }).format(new Date(expiresAt))
  return `Gjelder til ${date}`
}
