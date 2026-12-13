"use client"

/**
 * The lightbox's big page image under the fingers. Swipe left or right turns the
 * page and up or down changes version, with the neighbour following the finger;
 * pinch and double tap zoom, and one finger pans a zoomed page. The rules are in
 * `page-gesture-model.ts`.
 *
 * Only touch and pen are handled here. A mouse passes through untouched, but for a
 * click, which is a tap. Moves go
 * straight to the DOM, not through React, so the page keeps up with the finger.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react"
import {
  clampView,
  DOUBLE_TAP_MS,
  doubleTapView,
  fitContain,
  isDoubleTap,
  lockAxis,
  MAX_SCALE,
  MIN_LIVE_SCALE,
  NO_ZOOM,
  rubberBand,
  settleView,
  swipeTurnsPage,
  SWIPE_SLOP_PX,
  zoomAround,
} from "./page-gesture-model"
import type { Point, Size, SwipeAxis, Tap, ZoomView } from "./page-gesture-model"

export type SwipeDirection = "prev" | "next" | "earlier" | "later"

export interface SwipeTarget {
  /** What comes into view while swiping. */
  image: ReactNode
  go: () => void
}

export type SwipeTargets = Partial<Record<SwipeDirection, SwipeTarget>>

/** Space between the page and its neighbour while swiping. */
const PANEL_GAP_PX = 16
const TURN_MS = 180
const SETTLE_MS = 200
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)"
/** No move for this long before lifting means the finger had stopped. */
const STOPPED_AFTER_MS = 100
/** The longest a turn waits past its slide for the incoming page to be decoded. */
const DECODE_WAIT_MS = 400

/** Decode the images in `el` ahead of time, off the main thread, so they draw at
 *  once when they come into view. Gives up after `ms`. */
function decodeImages(el: Element | null | undefined, ms: number): Promise<void> {
  const images = el ? [...el.querySelectorAll("img")] : []
  const decoded = Promise.all(images.map((img) => img.decode().catch(() => undefined)))
  return Promise.race([decoded.then(() => undefined), new Promise<void>((r) => setTimeout(r, ms))])
}

const PANEL_TRANSFORM: Record<SwipeDirection, string> = {
  prev: `translateX(calc(-100% - ${PANEL_GAP_PX}px))`,
  next: `translateX(calc(100% + ${PANEL_GAP_PX}px))`,
  earlier: `translateY(calc(-100% - ${PANEL_GAP_PX}px))`,
  later: `translateY(calc(100% + ${PANEL_GAP_PX}px))`,
}

/** Finger left or up brings the next page or the later version, like the strip. */
function directionOf(axis: SwipeAxis, delta: number): SwipeDirection {
  if (axis === "x") return delta < 0 ? "next" : "prev"
  return delta < 0 ? "later" : "earlier"
}

type Gesture =
  | { kind: "idle" }
  /** One finger down, not yet moved far enough to tell what it is. */
  | { kind: "undecided"; start: Point }
  | { kind: "swipe"; axis: SwipeAxis; start: Point; last: Point; lastAt: number; velocity: number }
  | { kind: "pan"; start: Point; base: ZoomView; moved: boolean }
  | { kind: "pinch"; baseDistance: number; baseMid: Point; base: ZoomView }
  /** Nothing to do until every finger has lifted. */
  | { kind: "ignored" }

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

export function PageGestureStage({
  children,
  targets,
  resetKey,
  onZoomed,
  onTap,
}: {
  /** The page on screen. */
  children: ReactNode
  targets: SwipeTargets
  /** Changing it shows the whole page again (another version came on screen). */
  resetKey: string
  /** The page was zoomed for the first time, so the sharpest image is wanted. */
  onZoomed?: () => void
  /** A click, or one tap with no second tap after it (that one zooms). */
  onTap?: (at: { clientX: number; clientY: number; touch: boolean }) => void
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<Gesture>({ kind: "idle" })
  const view = useRef<ZoomView>(NO_ZOOM)
  const lastTap = useRef<Tap | null>(null)
  const turning = useRef(false)
  const lastTouchAt = useRef(0)
  const targetsRef = useRef(targets)
  targetsRef.current = targets
  const onZoomedRef = useRef(onZoomed)
  onZoomedRef.current = onZoomed
  const onTapRef = useRef(onTap)
  onTapRef.current = onTap
  /** The tap that waits to see whether a second one makes it a double tap. */
  const waitingTap = useRef<{ timer: ReturnType<typeof setTimeout>; run: () => void } | null>(null)
  const dropWaitingTap = useCallback(() => {
    if (waitingTap.current) clearTimeout(waitingTap.current.timer)
    waitingTap.current = null
  }, [])

  // Neighbours are only for touch; a mouse never swipes, so don't render them.
  const [touchSeen, setTouchSeen] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(any-pointer: coarse)").matches,
  )

  const boxSize = useCallback((): Size => {
    const stage = stageRef.current
    return { width: stage?.clientWidth ?? 0, height: stage?.clientHeight ?? 0 }
  }, [])

  const contentSize = useCallback((): Size => {
    const img = zoomRef.current?.querySelector("img")
    const natural = { width: img?.naturalWidth ?? 0, height: img?.naturalHeight ?? 0 }
    return fitContain(boxSize(), natural)
  }, [boxSize])

  /** A finger's place, from the centre of the stage. */
  const toPoint = useCallback((e: { clientX: number; clientY: number }): Point => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return { x: e.clientX - rect.left - rect.width / 2, y: e.clientY - rect.top - rect.height / 2 }
  }, [])

  const showView = useCallback(
    (next: ZoomView, animate: boolean) => {
      const el = zoomRef.current
      if (!el) return
      if (next.scale > 1.02 && view.current.scale <= 1.02) onZoomedRef.current?.()
      view.current = next
      el.style.transition = animate && !reducedMotion() ? `transform ${SETTLE_MS}ms ${EASE}` : "none"
      el.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.scale})`
    },
    [],
  )

  const showSwipe = useCallback((axis: SwipeAxis, offset: number, animateMs: number) => {
    const el = trackRef.current
    if (!el) return
    el.style.transition = animateMs > 0 && !reducedMotion() ? `transform ${animateMs}ms ${EASE}` : "none"
    el.style.transform = axis === "x" ? `translateX(${offset}px)` : `translateY(${offset}px)`
  }, [])

  // Another version on screen, or the window changed shape: the whole page again.
  useLayoutEffect(() => {
    showView(NO_ZOOM, false)
    lastTap.current = null
    dropWaitingTap()
  }, [resetKey, showView, dropWaitingTap])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage || typeof ResizeObserver === "undefined") return
    let width = stage.clientWidth
    const observer = new ResizeObserver(() => {
      if (stage.clientWidth === width) return
      width = stage.clientWidth
      showView(NO_ZOOM, false)
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [showView])

  useEffect(
    () => () => {
      dropWaitingTap()
    },
    [dropWaitingTap],
  )

  // The neighbours sit out of view, so Safari decodes them only when a swipe
  // drags them in, on the main thread, and the swipe stutters. Decode them now.
  const neighbourKey = touchSeen
    ? (Object.keys(PANEL_TRANSFORM) as SwipeDirection[]).filter((d) => targets[d]).join(",") + resetKey
    : ""
  useEffect(() => {
    if (!neighbourKey) return
    const track = trackRef.current
    // After the browser has had a frame to start loading them.
    const frame = requestAnimationFrame(() => {
      for (const panel of track?.querySelectorAll("[data-swipe-panel]") ?? []) void decodeImages(panel, 10_000)
    })
    return () => cancelAnimationFrame(frame)
  }, [neighbourKey])

  const startPinch = useCallback(() => {
    const [a, b] = [...pointers.current.values()]
    if (!a || !b) return
    showSwipe("x", 0, gesture.current.kind === "swipe" ? SETTLE_MS : 0)
    gesture.current = {
      kind: "pinch",
      baseDistance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      baseMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      base: view.current,
    }
  }, [showSwipe])

  const startPan = useCallback((at: Point, moved: boolean) => {
    gesture.current = { kind: "pan", start: at, base: view.current, moved }
  }, [])

  const releaseSwipe = useCallback(
    (g: Extract<Gesture, { kind: "swipe" }>, cancelled: boolean) => {
      const box = boxSize()
      const size = g.axis === "x" ? box.width : box.height
      const delta = g.axis === "x" ? g.last.x - g.start.x : g.last.y - g.start.y
      const direction = directionOf(g.axis, delta)
      // A finger that stopped before lifting has no speed left.
      const velocity = Date.now() - g.lastAt > STOPPED_AFTER_MS ? 0 : g.velocity
      if (cancelled || !targetsRef.current[direction] || !swipeTurnsPage(delta, velocity, size)) {
        showSwipe(g.axis, 0, SETTLE_MS)
        return
      }
      turning.current = true
      showSwipe(g.axis, Math.sign(delta) * (size + PANEL_GAP_PX), TURN_MS)
      const panel = trackRef.current?.querySelector(`[data-swipe-panel="${direction}"]`)
      const slideMs = reducedMotion() ? 0 : TURN_MS
      const slid = new Promise<void>((r) => setTimeout(r, slideMs))
      // The incoming page is drawn from the same URL after the swap, so once it is
      // decoded here it shows at once instead of blank. A page still loading does
      // not hold the turn long: it shows its preview until it is in.
      void Promise.all([slid, decodeImages(panel, slideMs + DECODE_WAIT_MS)]).then(() => {
        if (!stageRef.current) return
        // Read now, not at release: the list can reorder under an open lightbox,
        // and `go` navigates by its place in the list. Committed before the next
        // frame, so the slid page is never drawn in its old place for a frame.
        flushSync(() => targetsRef.current[direction]?.go())
        // After React has painted the new page (the card is often remounted).
        requestAnimationFrame(() => {
          turning.current = false
          showSwipe(g.axis, 0, 0)
        })
      })
    },
    [boxSize, showSwipe],
  )

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") return
    lastTouchAt.current = Date.now()
    if (!touchSeen) setTouchSeen(true)
    if (turning.current) return
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // The pointer is already gone: its up event will tidy up.
    }
    const at = toPoint(e)
    pointers.current.set(e.pointerId, at)
    if (pointers.current.size === 2) {
      startPinch()
    } else if (pointers.current.size === 1) {
      if (view.current.scale > 1.02) startPan(at, false)
      else gesture.current = { kind: "undecided", start: at }
    }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return
    lastTouchAt.current = Date.now()
    const at = toPoint(e)
    pointers.current.set(e.pointerId, at)
    const g = gesture.current

    if (g.kind === "undecided") {
      const axis = lockAxis(at.x - g.start.x, at.y - g.start.y)
      if (!axis) return
      // One version only: up and down have nothing to do.
      if (axis === "y" && !targetsRef.current.earlier && !targetsRef.current.later) {
        gesture.current = { kind: "ignored" }
        return
      }
      gesture.current = { kind: "swipe", axis, start: g.start, last: at, lastAt: Date.now(), velocity: 0 }
      return
    }

    if (g.kind === "swipe") {
      const now = Date.now()
      const elapsed = Math.max(1, now - g.lastAt)
      const step = g.axis === "x" ? at.x - g.last.x : at.y - g.last.y
      gesture.current = { ...g, last: at, lastAt: now, velocity: g.velocity * 0.6 + (step / elapsed) * 0.4 }
      const delta = g.axis === "x" ? at.x - g.start.x : at.y - g.start.y
      const box = boxSize()
      const size = g.axis === "x" ? box.width : box.height
      const hasTarget = targetsRef.current[directionOf(g.axis, delta)] !== undefined
      showSwipe(g.axis, hasTarget ? delta : rubberBand(delta, size), 0)
      return
    }

    if (g.kind === "pan") {
      const dx = at.x - g.start.x
      const dy = at.y - g.start.y
      const moved = g.moved || Math.hypot(dx, dy) >= SWIPE_SLOP_PX
      gesture.current = { ...g, moved }
      showView(clampView({ scale: g.base.scale, x: g.base.x + dx, y: g.base.y + dy }, boxSize(), contentSize()), false)
      return
    }

    if (g.kind === "pinch") {
      const [a, b] = [...pointers.current.values()]
      if (!a || !b) return
      const distance = Math.hypot(a.x - b.x, a.y - b.y)
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
      const scale = Math.min(MAX_SCALE, Math.max(MIN_LIVE_SCALE, (g.base.scale * distance) / g.baseDistance))
      const zoomed = zoomAround(g.base, scale, g.baseMid)
      showView({ scale, x: zoomed.x + mid.x - g.baseMid.x, y: zoomed.y + mid.y - g.baseMid.y }, false)
    }
  }

  const finishPointer = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!pointers.current.has(e.pointerId)) return
    lastTouchAt.current = Date.now()
    const at = pointers.current.get(e.pointerId) ?? toPoint(e)
    pointers.current.delete(e.pointerId)
    const g = gesture.current
    const left = pointers.current.size

    if (g.kind === "pinch") {
      if (left === 1) {
        // One finger still down: it pans a zoomed page, and never starts a swipe.
        const [remaining] = [...pointers.current.values()]
        if (view.current.scale > 1.02 && remaining) {
          startPan(remaining, true)
        } else {
          showView(settleView(view.current, boxSize(), contentSize()), true)
          gesture.current = { kind: "ignored" }
        }
        return
      }
      // A third finger was down: the pinch goes on with the two that are left.
      if (left === 2) {
        startPinch()
        return
      }
      if (left === 0) {
        showView(settleView(view.current, boxSize(), contentSize()), true)
        gesture.current = { kind: "idle" }
        // Two fingers lifting must not count as the first tap of a double tap.
        lastTap.current = null
      }
      return
    }
    if (left > 0) return

    if (g.kind === "swipe") releaseSwipe(g, cancelled)
    if (g.kind === "pan") showView(settleView(view.current, boxSize(), contentSize()), true)
    gesture.current = { kind: "idle" }

    const wasTap = (g.kind === "undecided" || (g.kind === "pan" && !g.moved)) && !cancelled
    if (!wasTap) {
      lastTap.current = null
      return
    }
    const tap: Tap = { x: at.x, y: at.y, at: Date.now() }
    if (isDoubleTap(lastTap.current, tap)) {
      lastTap.current = null
      dropWaitingTap()
      showView(doubleTapView(view.current, tap, boxSize(), contentSize()), true)
    } else {
      lastTap.current = tap
      // Two taps in a row on two places are two taps: the first has waited enough.
      const earlier = waitingTap.current
      dropWaitingTap()
      earlier?.run()
      const { clientX, clientY } = e
      const run = () => {
        waitingTap.current = null
        onTapRef.current?.({ clientX, clientY, touch: true })
      }
      waitingTap.current = { run, timer: setTimeout(run, DOUBLE_TAP_MS) }
    }
  }

  const directions = Object.keys(PANEL_TRANSFORM) as SwipeDirection[]

  return (
    <div
      ref={stageRef}
      data-page-gesture-stage=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finishPointer(e, false)}
      onPointerCancel={(e) => finishPointer(e, true)}
      onClick={(e) => {
        // A finger's tap also ends in a click, and is handled above.
        if (Date.now() - lastTouchAt.current < 1500) return
        onTapRef.current?.({ clientX: e.clientX, clientY: e.clientY, touch: false })
      }}
      onContextMenu={(e) => {
        // A long press on a phone, not a right-click: no "save image" menu.
        if (Date.now() - lastTouchAt.current < 1500) e.preventDefault()
      }}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        overflow: "hidden",
        touchAction: "none",
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
        WebkitTapHighlightColor: "transparent",
      }}
    >
      <div ref={trackRef} style={{ position: "absolute", inset: 0 }}>
        <div ref={zoomRef} style={{ position: "absolute", inset: 0, transformOrigin: "center" }}>
          {children}
        </div>
        {touchSeen &&
          directions.map((direction) => {
            const target = targets[direction]
            if (!target) return null
            return (
              <div
                key={direction}
                aria-hidden="true"
                data-swipe-panel={direction}
                style={{ position: "absolute", inset: 0, transform: PANEL_TRANSFORM[direction], pointerEvents: "none" }}
              >
                {target.image}
              </div>
            )
          })}
      </div>
    </div>
  )
}
