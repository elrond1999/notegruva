"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"

/**
 * Re-render the server page every few seconds while something on it is still
 * being processed, so a dropped batch turns into its note sets without a
 * manual reload. Renders nothing; inactive once everything is done. A hidden
 * tab skips its turns and catches up when it is shown again: every refresh
 * renders the whole page on the `web` machine (docs/spec/processing-pipeline.md,
 * *Client safe-to-leave contract*).
 */
export function AutoRefresh({ active, intervalMs = 5000 }: { active: boolean; intervalMs?: number }) {
  const router = useRouter()
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh()
    }, intervalMs)
    const onVisible = () => {
      if (!document.hidden) router.refresh()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [active, intervalMs, router])
  return null
}
