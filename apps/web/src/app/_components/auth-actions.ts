"use server"

import { signOut } from "@workos-inc/authkit-nextjs"

/** "Logg ut" in the user menu: ends the WorkOS session and redirects. */
export async function signOutAction(): Promise<void> {
  await signOut()
}
