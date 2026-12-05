/**
 * Sign-in entry point. AuthKit v4's `getSignInUrl()` writes a PKCE cookie, so
 * it can only run in a Route Handler or Server Action — not during a Server
 * Component render. The landing page links here, and this redirects on to the
 * WorkOS hosted sign-in flow.
 */
import { redirect } from "next/navigation"
import { getSignInUrl } from "@workos-inc/authkit-nextjs"

export async function GET() {
  redirect(await getSignInUrl())
}
