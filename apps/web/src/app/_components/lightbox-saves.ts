"use client"

import { createContext, useContext } from "react"
import type { PageVerdict } from "@/lib/page-verdict"

/** What a lightbox changed on the pages it shows: verdicts (null takes one
 *  away; `useInstead` is the version to use for one ignored), or the version
 *  of a page the set uses. */
export type LightboxChange =
  | {
      kind: "verdicts"
      verdicts: ReadonlyArray<readonly [pageId: string, verdict: PageVerdict | null]>
      useInstead?: string
    }
  | { kind: "version"; keep: string; demote: string }

export interface LightboxSave {
  change: LightboxChange
  failText: string
  /** The server action. Safe to run twice (save-queue.ts). */
  run: () => Promise<unknown>
  /** The change was not saved. True when the lightbox showed the message, so
   *  nobody else has to: false once it is closed. */
  onFailed: (message: string) => boolean
}

/**
 * How the page behind a lightbox takes what is decided in it: it puts the
 * save in the tab's queue (save-queue.ts) with the change as its own data
 * shows it. The lightbox shows its verdicts itself, so the page behind takes
 * them when it closes (`hold`).
 */
export interface LightboxSaves {
  save: (save: LightboxSave) => void
  /** The lightbox is open; call the answer when it closes. */
  hold: () => () => void
}

/** Provided by the set's page and the staging area; null in Storybook. */
export const LightboxSavesContext = createContext<LightboxSaves | null>(null)

export function useLightboxSaves(): LightboxSaves | null {
  return useContext(LightboxSavesContext)
}
