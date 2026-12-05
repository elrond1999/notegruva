"use client"

import { useEffect, useRef } from "react"

/** One image to warm, described the way the `<img>` that shows it is, so the
 *  browser picks the same `srcset` candidate and the later render is a cache
 *  hit. */
export interface PreloadImage {
  src: string
  srcSet?: string
  sizes?: string
}

/** How many images load at once. Low enough that the image the user moves
 *  to next is never stuck behind a long queue of far-away pages. */
const CONCURRENCY = 3

/** Indexes `0..count-1` ordered by distance from `center`:
 *  center, +1, -1, +2, -2 … Empty when `center` is out of range. */
export function rippleOrder(count: number, center: number): number[] {
  const order: number[] = []
  if (center < 0 || center >= count) return order
  order.push(center)
  for (let d = 1; order.length < count; d++) {
    if (center + d < count) order.push(center + d)
    if (center - d >= 0) order.push(center - d)
  }
  return order
}

function preloadKey(img: PreloadImage): string {
  return `${img.src}|${img.srcSet ?? ""}|${img.sizes ?? ""}`
}

/**
 * Warm the browser cache for `images`, which the caller orders nearest
 * first. Loading ripples outward a few at a time until every image is in.
 * When the order changes (the user moved), the queue is rebuilt from the new
 * position; images already loaded or in flight are not fetched again.
 */
export function useProximityPreload(images: PreloadImage[]): void {
  const doneRef = useRef(new Set<string>())
  const inFlightRef = useRef(new Set<string>())
  const queueRef = useRef<PreloadImage[]>([])
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      queueRef.current = []
    }
  }, [])

  // Keyed on the joined order so a re-render with the same list is a no-op.
  const orderKey = images.map(preloadKey).join("\n")

  useEffect(() => {
    const done = doneRef.current
    const inFlight = inFlightRef.current
    queueRef.current = images.filter((img) => {
      const k = preloadKey(img)
      return !done.has(k) && !inFlight.has(k)
    })

    const pump = () => {
      while (
        aliveRef.current &&
        inFlight.size < CONCURRENCY &&
        queueRef.current.length > 0
      ) {
        const next = queueRef.current.shift()
        if (!next) break
        const k = preloadKey(next)
        if (done.has(k) || inFlight.has(k)) continue
        inFlight.add(k)
        const el = new Image()
        el.decoding = "async"
        const settle = () => {
          inFlight.delete(k)
          // A failed load counts as done too: retrying a 404 in a loop helps
          // nobody, and the visible `<img>` will try again on its own.
          done.add(k)
          pump()
        }
        el.onload = settle
        el.onerror = settle
        // `sizes` and `srcset` before `src`, so the browser does not start a
        // fetch for the fallback `src` first.
        if (next.sizes) el.sizes = next.sizes
        if (next.srcSet) el.srcset = next.srcSet
        el.src = next.src
      }
    }
    pump()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey])
}
