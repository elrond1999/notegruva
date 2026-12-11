import type { GatherVerdict } from "@notegruva/core/pipeline"

/** What gathering by a line of text passes between server and browser
 *  (lib/text-gather.ts). Types only, so the browser can import it. */

/** Why a set gives no pages. */
export type GatherBlock = "approved" | "published" | "uploading" | "processing" | "whole-set"

/** A note set with fitting pages. */
export interface GatherSet {
  id: string
  title: string
  count: number
  /** Stands for exactly the counted pages. Sent back with the move, so pages
   *  the person never saw counted do not move. */
  key: string
  blocked: GatherBlock | null
  /** On a set's page: the counted pages in the set's order, to show before they
   *  leave it. Empty for a set that gives none, and in the staging area. */
  pages: Array<{ id: string; version: number | null }>
}

export interface GatherAnswer {
  verdict: GatherVerdict
  /** Other songs the text is found in: other sets, and unsorted titles. */
  songs: number
  /** The sets among them. */
  otherSets: number
  /** Fitting pages already in the set on screen. */
  own: number
  unsorted: { count: number; key: string }
  /** On a set's page: the sets pages can be taken from. In the staging area:
   *  the sets the pages can be put in, where count and key are the unsorted
   *  pages that would go there. Empty unless the verdict is ok: "Trumpet 1"
   *  would name every set for nothing. */
  sets: GatherSet[]
}

/** A line of text on the page, with its place as shares of the image. */
export interface GatherLine {
  /** What is searched for when it is tapped. */
  text: string
  box: { left: number; top: number; width: number; height: number }
  answer: GatherAnswer
}

export interface GatherRequest {
  /** The page on screen. */
  fileId: string
  texts: string[]
  /** The set to fill, or null in the staging area for a new one. */
  into: string | null
  /** Where the pages come from, as counted. */
  unsortedKey: string | null
  sets: Array<{ id: string; key: string }>
  confirmed: boolean
}

export type GatherResult =
  | { ok: true; noteSetId: string; moved: number; isNew: boolean }
  /** The pages changed since they were counted. Nothing moved. */
  | { changed: GatherAnswer }
  | { needsConfirmation: true }
  | { error: string }

/** A gather that can be undone, for the message on the set's page. */
export interface UndoableGather {
  id: string
  /** The set is analyzed again after the gather; until then it must wait. */
  ready: boolean
  moved: number
  unsorted: number
  from: Array<{ title: string; count: number }>
}
