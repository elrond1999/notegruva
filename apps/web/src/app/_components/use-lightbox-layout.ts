"use client"

import { useSyncExternalStore } from "react"

/** Fingers, or a window too narrow for the desktop layout. */
const TOUCH_QUERY = "(hover: none) and (pointer: coarse), (max-width: 700px)"
/** A phone on its side: the buttons go beside the page, and the strip goes. */
const SHORT_QUERY = "(max-height: 500px)"
const WIDE_QUERY = "(min-width: 900px)"
const NARROW_QUERY = "(max-width: 700px)"
const QUERIES = [TOUCH_QUERY, SHORT_QUERY, WIDE_QUERY, NARROW_QUERY]

export interface LightboxLayout {
  /** Big buttons, no key hints, the strip above the buttons. */
  touch: boolean
  /** Touch and short: page and buttons side by side, no strip. */
  short: boolean
  /** Room for the arrows beside the page. Phones and small tablets swipe. */
  arrows: boolean
  /** Too narrow for words on the menu button. */
  narrow: boolean
}

function subscribe(onChange: () => void): () => void {
  const lists = QUERIES.map((q) => window.matchMedia(q))
  for (const list of lists) list.addEventListener("change", onChange)
  return () => {
    for (const list of lists) list.removeEventListener("change", onChange)
  }
}

/** A string, so an unchanged layout does not re-render anyone. */
function snapshot(): string {
  return QUERIES.map((q) => (window.matchMedia(q).matches ? "1" : "0")).join("")
}

/** Which of the lightbox's layouts fits this screen (docs/spec.md, *Page review*). */
export function useLightboxLayout(): LightboxLayout {
  const key = useSyncExternalStore(subscribe, snapshot, () => "0010")
  const touch = key[0] === "1"
  return {
    touch,
    short: touch && key[1] === "1",
    arrows: !touch || key[2] === "1",
    narrow: key[3] === "1",
  }
}
