export const dynamic = "force-dynamic"

import { redirect } from "next/navigation"
import { withAuth } from "@workos-inc/authkit-nextjs"

/**
 * The public landing now lives in the standalone static marketing site
 * (`apps/marketing`, served from the apex `notegruva.no`). On the app domain
 * `app.notegruva.no`, `/` is no longer a page — it's just a router: signed-in
 * users go to the app home, anonymous visitors to sign-in via `/login` (a Route
 * Handler that sets the PKCE cookie before the WorkOS hosted flow).
 *
 * `/` stays in `unauthenticatedPaths` (see `src/proxy.ts`) so anonymous
 * visitors reach this redirect rather than being bounced by the auth gate.
 */
export default async function RootRedirect() {
  const { user } = await withAuth()
  redirect(user ? "/notesett" : "/login")
}
