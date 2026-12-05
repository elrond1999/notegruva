"use client"

import { useState, useTransition } from "react"
import { forgetPortalLogin } from "../actions"
import { PortalLoginSavedView } from "./portal-login-saved-view"

/** The *Styreportalen* tab's saved login, with the forget action wired up. */
export function PortalLoginSaved({ email, savedAt }: { email: string | null; savedAt: string | null }) {
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function forget() {
    if (!confirm("Glemme passordet? Når innloggingen går ut, må du logge inn på Styreportalen igjen.")) {
      return
    }
    startTransition(async () => {
      try {
        await forgetPortalLogin()
        setError(null)
      } catch {
        setError("Klarte ikke å glemme passordet. Prøv igjen.")
      }
    })
  }

  return (
    <PortalLoginSavedView email={email} savedAt={savedAt} pending={pending} error={error} onForget={forget} />
  )
}
