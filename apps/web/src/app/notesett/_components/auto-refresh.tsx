"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"

/**
 * Re-render the server page every few seconds while something on it is still
 * being processed, so a dropped batch turns into its note sets without a
 * manual reload. Renders nothing; inactive once everything is done.
 */
export function AutoRefresh({ active, intervalMs = 5000 }: { active: boolean; intervalMs?: number }) {
  const router = useRouter()
  useEffect(() => {
    performance.mark("notegruva:refresh-mounted")
    if (!active) return
    const timer = setInterval(() => router.refresh(), intervalMs)
    return () => clearInterval(timer)
  }, [active, intervalMs, router])
  return null
}
