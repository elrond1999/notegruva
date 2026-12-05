/**
 * The sign-out button. It lives in Innstillinger (`AccountBar`), and in the
 * top bar only while there is no org yet (the org picker, the demo offer), so
 * nobody is trapped there. The signed-in email is a hover tooltip. Renders
 * nothing without a session, where it would have nothing to sign out of.
 */
import { withAuth, signOut } from "@workos-inc/authkit-nextjs"
import { Button } from "@radix-ui/themes"

export async function AuthControls() {
  const { user } = await withAuth()
  if (!user) return null

  return (
    <form
      action={async () => {
        "use server"
        await signOut()
      }}
    >
      <Button size="1" variant="soft" color="gray" type="submit" title={user.email}>
        Logg ut
      </Button>
    </form>
  )
}
