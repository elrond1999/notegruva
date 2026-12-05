"use client"

import { errorMessage } from "@/lib/error-message"
import { useEffect, useRef, useState } from "react"
import { loginWithPassword, type LoginResult } from "./external-sync"
import { PortalLoginView } from "./portal-login-view"

/**
 * The Styreportalen login a sync waits on (see `waitForLogin`). Runs the
 * password login and reports the result through `onDone`. A failed login
 * stays in the form for another try. Unmounting (the sync was cancelled)
 * aborts the request, which also closes the server's browser.
 */
export function PortalLogin({
  onDone,
  onCancel,
}: {
  onDone: (result: LoginResult) => void
  onCancel: () => void
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ctrl = useRef<AbortController | null>(null)

  useEffect(() => () => ctrl.current?.abort(), [])

  const run = async (login: (signal: AbortSignal) => Promise<LoginResult>): Promise<LoginResult | null> => {
    const c = new AbortController()
    ctrl.current = c
    try {
      return await login(c.signal)
    } catch (err) {
      if (c.signal.aborted) return null
      return { ok: false, message: errorMessage(err, "Ukjent feil") }
    }
  }

  const submit = async (email: string, password: string, remember: boolean) => {
    setPending(true)
    setError(null)
    const result = await run((signal) => loginWithPassword(email, password, remember, signal))
    setPending(false)
    if (!result) return
    if (result.ok) onDone(result)
    else setError(result.message)
  }

  return (
    <PortalLoginView
      pending={pending}
      error={error}
      onSubmit={(email, password, remember) => void submit(email, password, remember)}
      onCancel={onCancel}
    />
  )
}
