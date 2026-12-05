/** Longest feedback message we accept, so a paste accident never becomes a
 *  huge mail. Its own module so the client dialog can import it without
 *  pulling the mail code into the browser bundle. */
export const FEEDBACK_MAX_LENGTH = 5000
