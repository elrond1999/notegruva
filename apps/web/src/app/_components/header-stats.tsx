"use client"

import { useEffect, useMemo, useState } from "react"
import { usePathname } from "next/navigation"
import { loadHeaderStats } from "@/app/notesett/actions"
import { HeaderStatsView } from "./header-stats-view"
import { headerFacts, ROTATE_MS, type HeaderStats as Stats } from "./header-stats-model"
import { useRotatingIndex } from "./use-rotating-index"

/**
 * The fact beside the brand: it turns between how many note sets are
 * published, how many pages are scanned and what that paper would weigh and
 * measure (header-stats-model.ts), and a click opens them all. The layout
 * renders the numbers, and again whenever a page refreshes itself; they are
 * also fetched on navigation. The only timer is the one that turns the
 * facts, and it reads nothing from the server, so an open tab does not keep
 * the database awake. The turning stops while the pointer or the focus is on
 * it and while the overview is open. Hidden when there is nothing to show.
 */
export function HeaderStats({ initial }: { initial: Stats }) {
  const [stats, setStats] = useState(initial)
  const [open, setOpen] = useState(false)
  const [held, setHeld] = useState(false)
  const pathname = usePathname()
  // A page that refreshes itself (the home page during an upload) renders
  // the layout again with fresh numbers: follow them, so the count moves
  // together with the page's Publisert group.
  useEffect(() => setStats(initial), [initial.published, initial.pages])
  useEffect(() => {
    let cancelled = false
    void loadHeaderStats()
      .then((next) => {
        if (!cancelled) setStats(next)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [pathname])
  const facts = useMemo(() => headerFacts(stats), [stats])
  const index = useRotatingIndex(facts.length, !open && !held, ROTATE_MS)
  if (facts.length === 0) return null
  return (
    <HeaderStatsView facts={facts} index={index} open={open} onOpenChange={setOpen} onHoldChange={setHeld} />
  )
}
