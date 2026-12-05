/**
 * WorkOS AuthKit callback. The hosted sign-in flow redirects here with a code;
 * `handleAuth` exchanges it for a session cookie and redirects on to the app.
 *
 * The redirect target registered in the WorkOS dashboard must point at this
 * route (`NEXT_PUBLIC_WORKOS_REDIRECT_URI`, e.g. https://notegruva.no/callback).
 */
import { handleAuth } from "@workos-inc/authkit-nextjs"

// Without `baseURL`, handleAuth builds the post-sign-in redirect from the
// request URL — which under the custom server (server.ts) is the internal
// bind address (http://0.0.0.0:8080), not the public host. Derive the public
// origin from the redirect URI, which is correct in every environment.
const redirectUri = process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI
const baseURL = redirectUri ? new URL(redirectUri).origin : undefined

// After sign-in, land on the app home (the note-set archive). `/` is the public
// landing for anonymous visitors; authenticated users belong on /notesett.
export const GET = handleAuth({ returnPathname: "/notesett", baseURL })
