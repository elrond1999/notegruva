"use client"

import { useCallback, useEffect } from "react"
import { useRouter } from "next/navigation"
import { useProcessingSteps, type StepView } from "@/app/_components/processing-steps"

/**
 * Re-render the server page every few seconds while something on it is still
 * being processed, so a dropped batch turns into its note sets without a
 * manual reload. Renders nothing; inactive once everything is done. A hidden
 * tab skips its turns and catches up when it is shown again: every refresh
 * renders the whole page on the `web` machine (docs/spec/processing-pipeline.md,
 * *Client safe-to-leave contract*).
 *
 * `steps` are the sets the page shows as being processed, with their
 * `pipeline_status`. With them the page keeps in step with the activity pill
 * (processing-steps.ts): it renders again at once when the pill sees a step
 * the page does not show yet, and the pill asks at once when the page does.
 * `shown` limits that to the sets on the page; without it, every set counts.
 */
export function AutoRefresh({
  active,
  intervalMs = 5000,
  steps,
  shown,
}: {
  active: boolean
  intervalMs?: number
  steps?: StepView
  shown?: readonly string[]
}) {
  const router = useRouter()
  useEffect(() => {
    performance.mark("notegruva:refresh-mounted")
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

  const shownKey = shown?.join(",") ?? null
  const covers = useCallback(
    (id: string) => shownKey === null || shownKey.split(",").includes(id),
    [shownKey],
  )
  const refresh = useCallback(() => {
    if (!document.hidden) router.refresh()
  }, [router])
  useProcessingSteps(steps ?? null, refresh, covers)
  return null
}
