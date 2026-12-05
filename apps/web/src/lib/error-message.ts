import { unstable_isUnrecognizedActionError } from "next/navigation"

/** Shown when the server no longer has the Server Action this tab called.
 *  That happens when a deploy renamed or removed the action while the tab was
 *  open (docs/spec.md, *Deploys and shutdown*). Only a reload fixes it, so
 *  "try again" alone would just fail again. */
export const STALE_TAB_MESSAGE =
  "Notegruva er oppdatert. Last inn siden på nytt og prøv igjen."

/** The text to show the user for a failed call: the error's own message, or
 *  `fallback` when it has none. A Server Action the server does not know gets
 *  STALE_TAB_MESSAGE instead of Next's English text. */
export function errorMessage(err: unknown, fallback: string): string {
  if (unstable_isUnrecognizedActionError(err)) return STALE_TAB_MESSAGE
  return err instanceof Error ? err.message : fallback
}
