/**
 * Whether a failed server action got no answer from the app, so the same call
 * may be sent again: the network was gone, the connection broke half way, or
 * Fly's proxy answered with its own 502, 503 or 504 because a deploy or a cold
 * start left no machine. An error the app itself threw is an answer, and
 * sending the call again would only fail again.
 *
 * Next does not hand the status on, so this reads the error it makes: E394 is
 * "the answer is not one of the app's" (server-action-reducer.js).
 */
const NOT_THE_APPS_ANSWER = "E394"

/** What browsers call a request that never got an answer: Chrome, Safari, Firefox. */
const NETWORK_ERROR = /failed to fetch|load failed|network ?error|network connection was lost/i

/** React's words for an answer that stopped half way. */
const CUT_OFF = "Connection closed."

export function isNoAnswerError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  // Thrown by the action on the server: Next marks it with a digest.
  if ("digest" in err) return false
  if ("__NEXT_ERROR_CODE" in err && err.__NEXT_ERROR_CODE === NOT_THE_APPS_ANSWER) return true
  return err.message === CUT_OFF || NETWORK_ERROR.test(err.message)
}

/** The action answered with a redirect: Next is already on its way there. */
export function isRedirectAnswer(err: unknown): boolean {
  return (
    err instanceof Error && "digest" in err && typeof err.digest === "string" && err.digest.startsWith("NEXT_REDIRECT")
  )
}
