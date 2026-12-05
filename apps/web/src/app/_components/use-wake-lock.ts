"use client"

import { useEffect } from "react"

/**
 * While `active`, keep the screen awake (Screen Wake Lock API), so the
 * computer does not go to sleep and cut a long upload that runs over this
 * page's connection. The browser drops the lock when the tab is hidden, so
 * it is taken again each time the tab comes back. Does nothing where the
 * API is missing (older Safari, http).
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return
    let lock: WakeLockSentinel | null = null
    let stopped = false

    const acquire = async () => {
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return
      try {
        const next = await navigator.wakeLock.request("screen")
        if (stopped) void next.release()
        else lock = next
      } catch {
        // Refused (battery saver, policy): the upload still runs.
      }
    }
    const onVisibility = () => void acquire()

    void acquire()
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      stopped = true
      document.removeEventListener("visibilitychange", onVisibility)
      void lock?.release()
    }
  }, [active])
}
