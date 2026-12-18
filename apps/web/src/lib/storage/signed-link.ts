/**
 * Timing of the signed links a browser gets for page images
 * (docs/spec/storage-and-database.md, *S3 provider*).
 *
 * A link is signed for the fixed window the current time falls in, not for
 * "now": every link for one object made in the same window is then the same
 * URL, so the browser's cache of the image keeps working across page loads.
 * It stays valid for a day, so a link handed out at the end of a window still
 * has at least `SIGNED_LINK_TTL_S - SIGNING_WINDOW_MS` left.
 */
export const SIGNING_WINDOW_MS = 12 * 60 * 60 * 1000
export const SIGNED_LINK_TTL_S = 24 * 60 * 60

/** The start of the 12-hour window (UTC) that `now` falls in. */
export function signingWindow(now: Date): Date {
  return new Date(Math.floor(now.getTime() / SIGNING_WINDOW_MS) * SIGNING_WINDOW_MS)
}
