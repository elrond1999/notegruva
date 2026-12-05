"use client"

import { useEffect, useRef } from "react"

/**
 * While `active`, ask before the director leaves the page: the browser's
 * own prompt on close, reload or a typed URL (`beforeunload`), and
 * `message` in a confirm when they click a link to another page in the
 * app or press the browser's back button, which `beforeunload` does not
 * see. If they leave anyway, `onLeave` runs first.
 */
export function useLeaveGuard(active: boolean, message: string, onLeave?: () => void): void {
  const onLeaveRef = useRef(onLeave)
  useEffect(() => {
    onLeaveRef.current = onLeave
  })

  useEffect(() => {
    if (!active) return
    let leaving = false
    const leave = () => {
      leaving = true
      onLeaveRef.current?.()
    }

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      // Browsers show their own text, but some still need returnValue set.
      event.returnValue = message
    }

    // Capture on the document runs before Next's <Link> handler, which
    // React attaches lower down, so stopping here stops the navigation.
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null
      if (!(link instanceof HTMLAnchorElement)) return
      if (link.target && link.target !== "_self") return
      if (link.hasAttribute("download")) return
      const url = new URL(link.href, window.location.href)
      if (url.origin !== window.location.origin) return
      if (url.pathname === window.location.pathname && url.search === window.location.search) return

      if (window.confirm(message)) {
        leave()
        return
      }
      event.preventDefault()
      event.stopPropagation()
    }

    // Back button: stack a copy of this page on the history, so pressing
    // back only pops the copy. Next's router copies its own state into it,
    // and popping to the same URL restores the same page. Then ask, and
    // either put the copy back or take the real step back.
    const pushGuardEntry = () => window.history.pushState({ leaveGuard: true }, "", window.location.href)
    const onPopState = () => {
      if (leaving) return
      if (window.confirm(message)) {
        leave()
        window.history.back()
      } else {
        pushGuardEntry()
      }
    }
    pushGuardEntry()

    window.addEventListener("beforeunload", onBeforeUnload)
    document.addEventListener("click", onClick, true)
    window.addEventListener("popstate", onPopState)
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload)
      document.removeEventListener("click", onClick, true)
      window.removeEventListener("popstate", onPopState)
      // Done while still on the page: drop the copy so back works as before.
      const state: unknown = window.history.state
      const ours = typeof state === "object" && state !== null && "leaveGuard" in state
      if (!leaving && ours) window.history.back()
    }
  }, [active, message])
}
