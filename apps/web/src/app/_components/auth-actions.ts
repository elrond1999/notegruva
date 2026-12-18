"use server"

import { getWorkOS, signOut, withAuth } from "@workos-inc/authkit-nextjs"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"

export async function signOutAction(): Promise<void> {
  // This staging environment has no AuthKit homepage. Hosted logout redirects
  // to a WorkOS error page even with returnTo. Revoke before leaving the app.
  if (process.env.FLY_APP_NAME !== "notegruva-elrond1999") return signOut()
  try {
    const { sessionId } = await withAuth()
    if (sessionId) await getWorkOS().userManagement.revokeSession({ sessionId })
  } catch {
    // Let AuthKit handle stale sessions and clear its PKCE cookies as well.
    return signOut()
  }
  const jar = await cookies()
  jar.delete(process.env.WORKOS_COOKIE_NAME || "wos-session")
  redirect("/")
}
