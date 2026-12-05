"use client"

import { useState, useTransition } from "react"
import { startDemo } from "./org-actions"
import { DemoOfferView } from "./demo-offer-view"

/**
 * Shown in place of the app when the signed-in user belongs to no
 * organization (resolveOrgContext "none"). They can start a demo org of their
 * own, with room for a few note sets, or wait for an invite. The limit and
 * contact address come from lib/org-plan.ts, passed in so this client
 * component doesn't import the server-only module.
 */
export function DemoOffer({ limit, supportEmail }: { limit: number; supportEmail: string }) {
  const [name, setName] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function start() {
    setError(null)
    startTransition(async () => {
      try {
        // Redirects into the new org on success.
        await startDemo(name)
      } catch {
        setError("Kunne ikke starte demoen. Prøv igjen, eller kontakt oss.")
      }
    })
  }

  return (
    <DemoOfferView
      limit={limit}
      supportEmail={supportEmail}
      name={name}
      onNameChange={setName}
      onSubmit={start}
      pending={pending}
      error={error}
    />
  )
}
