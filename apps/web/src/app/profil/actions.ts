"use server"

import { revalidatePath } from "next/cache"
import { getWorkOS, withAuth } from "@workos-inc/authkit-nextjs"
import { cleanName } from "@/lib/person-labels"

/**
 * **Lagre** on `/profil` (UC-7b): save the signed-in person's first and last
 * name to WorkOS. The user id is always the session's own, never one from the
 * form, so nobody can rename someone else.
 */
export async function updateProfile(firstName: string, lastName: string): Promise<void> {
  const { user } = await withAuth()
  if (!user) throw new Error("Ikke innlogget")

  await getWorkOS().userManagement.updateUser({
    userId: user.id,
    firstName: cleanName(firstName),
    lastName: cleanName(lastName),
  })
  revalidatePath("/profil")
}
