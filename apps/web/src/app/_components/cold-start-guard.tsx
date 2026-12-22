"use client"

import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { usePathname } from "next/navigation"
import { isServerAction } from "./cold-start-rules"
import { saveQueue } from "./use-save-queue"
import { WakingScreen } from "./waking-screen"

/**
 * Shows the "getting ready" splash when an *already-loaded* (stale) tab
 * acts against a scaled-to-zero Fly machine — or against one mid-deploy.
 *
 * The service worker only covers hard document navigations. But a returning
 * user looking at a stale page who clicks a `<Link>` (a client-side RSC fetch),
 * calls `router.push`, or submits a Server Action gets none of that — the
 * request just hangs while the VM cold-starts, and the UI sits there. The SW
 * can't help: returning HTML for an RSC/action request would corrupt it.
 *
 * So this runs on the client: it passively watches same-origin app requests
 * (without altering them), and reacts to two signatures:
 *
 * - **Stall** (cold start): a user-initiated request still pending past a
 *   threshold while the machine boots.
 * - **Failure** (deploy window): a request that rejects (connection severed by
 *   a machine being replaced) or comes back 5xx (Fly proxy with no machine to
 *   route to). Uploads are included here even though they're exempt from stall
 *   tracking — a long-running upload is normal, a *failed* one is not.
 *
 * Both paths *confirm* the machine is actually down by probing `/api/health`
 * before showing the splash, which polls health and resumes (to the link's
 * destination, or a reload) once the machine answers. The health probe is the
 * gate that keeps a merely-slow server — or an app-level bug the server is
 * perfectly healthy through — from ever flashing the splash. Production-only,
 * mirroring the service worker.
 *
 * A small change being saved never raises the splash: the save queue
 * (save-queue.ts) sends it again itself, behind the page.
 */
const STALL_MS = 2500
const HEALTH_TIMEOUT_MS = 2500
const POLL_MS = 2000
// A stall only counts if the user did something recently — so a background
// status poll hanging while they're idle doesn't throw up the splash unprompted.
const INTERACTION_WINDOW_MS = 15000

function trackedPath(raw: string): string | null {
  try {
    const url = new URL(raw, window.location.href)
    if (url.origin !== window.location.origin) return null
    const p = url.pathname
    if (p === "/api/health") return null // the probe itself
    if (p.startsWith("/api/external")) return null // long-lived: SSE, ws
    if (p.startsWith("/api/files/")) return null // image streams
    if (p.startsWith("/fonts/") || p.startsWith("/_next/static/")) return null // static assets
    return p
  } catch {
    return null
  }
}

/** Stall tracking: pending-too-long. Uploads are exempt — they're slow by nature. */
function isStallTrackedUrl(raw: string): boolean {
  const p = trackedPath(raw)
  return p !== null && !p.startsWith("/api/ingest")
}

/** Failure tracking: rejected or 5xx. Uploads included — a failed one is never normal. */
function isFailureTrackedUrl(raw: string): boolean {
  return trackedPath(raw) !== null
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input
  if (input instanceof URL) return input.href
  return input.url
}

export function ColdStartGuard(): React.JSX.Element | null {
  const [mounted, setMounted] = useState(false)
  const [waking, setWaking] = useState(false)
  const pathname = usePathname()

  const wakingRef = useRef(false)
  const cancelledRef = useRef(false)
  const lastInteraction = useRef(0)
  const intendedUrl = useRef<string | null>(null)

  useEffect(() => setMounted(true), [])

  // If the route changes while the splash is up, the pending navigation
  // resolved on its own (the machine woke) — just hide and stop polling.
  useEffect(() => {
    if (wakingRef.current) {
      wakingRef.current = false
      cancelledRef.current = true
      setWaking(false)
    }
    // Only react to pathname changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return
    if (typeof window === "undefined") return

    const origFetch = window.fetch.bind(window)

    const healthOk = async (timeoutMs: number): Promise<boolean> => {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), timeoutMs)
      try {
        const res = await origFetch("/api/health", {
          cache: "no-store",
          signal: ctrl.signal,
        })
        return res.ok
      } catch {
        return false
      } finally {
        clearTimeout(timer)
      }
    }

    const sleep = (ms: number): Promise<void> =>
      new Promise((resolve) => setTimeout(resolve, ms))

    const beginWaking = async (): Promise<void> => {
      if (wakingRef.current) return
      wakingRef.current = true
      cancelledRef.current = false
      setWaking(true)

      // Poll until the machine answers, then resume the user's intent.
      while (!cancelledRef.current) {
        await sleep(POLL_MS)
        if (cancelledRef.current) return
        if (await healthOk(HEALTH_TIMEOUT_MS)) break
      }
      if (cancelledRef.current) return

      const target = intendedUrl.current
      if (target && target !== window.location.href) {
        window.location.assign(target)
      } else {
        window.location.reload()
      }
    }

    const onStall = async (): Promise<void> => {
      if (wakingRef.current) return
      if (Date.now() - lastInteraction.current > INTERACTION_WINDOW_MS) return
      // Confirm it's actually a cold machine, not just a slow query.
      if (await healthOk(HEALTH_TIMEOUT_MS)) return
      void beginWaking()
    }

    // A request rejected (connection severed mid-deploy) or answered 5xx. Same
    // gates as a stall: recent interaction, and the health probe must FAIL —
    // a healthy server answering one request with a 500 is an app error the
    // app's own UI should surface, not a downtime splash.
    const onFailure = async (): Promise<void> => {
      if (wakingRef.current) return
      if (Date.now() - lastInteraction.current > INTERACTION_WINDOW_MS) return
      if (await healthOk(HEALTH_TIMEOUT_MS)) return
      void beginWaking()
    }

    const patchedFetch: typeof window.fetch = (input, init) => {
      const promise = origFetch(input, init)
      if (isServerAction(init) && saveQueue.inFlight()) return promise
      const url = requestUrl(input)
      if (isStallTrackedUrl(url)) {
        let settled = false
        const timer = setTimeout(() => {
          if (!settled) void onStall()
        }, STALL_MS)
        const done = (): void => {
          settled = true
          clearTimeout(timer)
        }
        promise.then(done, done)
      }
      if (isFailureTrackedUrl(url)) {
        promise.then(
          (res) => {
            if (res.status >= 500) void onFailure()
          },
          (err: unknown) => {
            // Client-initiated aborts (navigation away, component unmount)
            // are not server failures.
            if (err instanceof DOMException && err.name === "AbortError") return
            void onFailure()
          },
        )
      }
      return promise
    }
    window.fetch = patchedFetch

    const markInteraction = (): void => {
      lastInteraction.current = Date.now()
    }
    const onClick = (e: MouseEvent): void => {
      markInteraction()
      const target = e.target
      if (!(target instanceof Element)) return
      const anchor = target.closest("a[href]")
      if (!(anchor instanceof HTMLAnchorElement)) return
      if (anchor.target && anchor.target !== "_self") return
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
      try {
        const url = new URL(anchor.href, window.location.href)
        if (url.origin === window.location.origin) intendedUrl.current = url.href
      } catch {
        /* ignore malformed hrefs */
      }
    }

    window.addEventListener("pointerdown", markInteraction, true)
    window.addEventListener("keydown", markInteraction, true)
    window.addEventListener("click", onClick, true)

    return () => {
      cancelledRef.current = true
      if (window.fetch === patchedFetch) window.fetch = origFetch
      window.removeEventListener("pointerdown", markInteraction, true)
      window.removeEventListener("keydown", markInteraction, true)
      window.removeEventListener("click", onClick, true)
    }
  }, [])

  if (!mounted || !waking) return null

  return createPortal(
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100000,
        background: "#faf9f7",
      }}
    >
      <WakingScreen connecting />
    </div>,
    document.body
  )
}
