"use client"

import { useEffect, useRef } from "react"

const ENTRY_KEY = "lightboxOpen"

/** Our own `history.back()` calls not yet landed. They are async, so React's
 *  double effect in dev can see one land after it has stacked a new copy. */
let ownBacks = 0

function onOurEntry(): boolean {
  const state: unknown = window.history.state
  return typeof state === "object" && state !== null && ENTRY_KEY in state
}

/**
 * While a full-screen view is open, the back gesture and the back button close it
 * instead of leaving the page. The same trick as `useLeaveGuard`: stack a copy of
 * this page on the history, so back only pops the copy, and popping to the same
 * URL restores the same page in Next's router.
 *
 * `onBack` returns false when it only took a step inside the view (closed the
 * image editor), so the view stays open and back can be used again.
 */
export function useBackCloses(onBack: () => boolean): void {
  const onBackRef = useRef(onBack)
  useEffect(() => {
    onBackRef.current = onBack
  })

  useEffect(() => {
    let popped = false
    const push = () => window.history.pushState({ [ENTRY_KEY]: true }, "", window.location.href)
    const onPopState = () => {
      if (ownBacks > 0) return
      if (onBackRef.current()) popped = true
      else push()
    }
    push()
    window.addEventListener("popstate", onPopState)
    return () => {
      window.removeEventListener("popstate", onPopState)
      // Closed with the button: drop the copy so back works as before.
      if (popped || !onOurEntry()) return
      ownBacks++
      // After every other listener of this pop, a new copy's own among them.
      window.addEventListener("popstate", () => setTimeout(() => ownBacks--), { once: true })
      window.history.back()
    }
  }, [])
}
