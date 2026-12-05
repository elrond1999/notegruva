"use client"

import { useEffect } from "react"

/**
 * Registers the offline cold-start service worker (`public/sw.js`).
 *
 * Renders nothing. Registered only in production: the splash exists to cover
 * Fly's scale-to-zero cold start, and a worker caching navigations would only
 * get in the way of `next dev`'s HMR. Registering after `load` keeps the worker
 * off the critical path of the first paint.
 */
export function ServiceWorkerRegister(): null {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return
    }

    const register = (): void => {
      navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
        console.error("[sw] registration failed", error)
      })
    }

    if (document.readyState === "complete") {
      register()
      return
    }
    window.addEventListener("load", register, { once: true })
    return () => window.removeEventListener("load", register)
  }, [])

  return null
}
