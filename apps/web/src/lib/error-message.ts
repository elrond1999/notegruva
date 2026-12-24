import { unstable_isUnrecognizedActionError } from "next/navigation"

/** Shown when the server no longer has the Server Action this tab called.
 *  That happens when a deploy renamed or removed the action while the tab was
 *  open (docs/spec.md, *Deploys and shutdown*). Only a reload fixes it, so
 *  "try again" alone would just fail again. */
export const STALE_TAB_MESSAGE =
  "Notegruva er oppdatert. Last inn siden på nytt og prøv igjen."

/** What React puts in place of a message thrown on the server, in production. */
const HIDDEN_MESSAGE = "An error occurred in the Server Components render"

/** The text to show the user for a failed call: the error's own message, or
 *  `fallback` when it has none, or when the server kept it to itself. A Server
 *  Action the server does not know gets STALE_TAB_MESSAGE instead of Next's
 *  English text. */
export function errorMessage(err: unknown, fallback: string): string {
  if (unstable_isUnrecognizedActionError(err)) return STALE_TAB_MESSAGE
  if (err instanceof Error && err.message.startsWith(HIDDEN_MESSAGE)) return fallback
  return err instanceof Error ? err.message : fallback
}
