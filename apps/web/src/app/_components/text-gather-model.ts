/**
 * Tapping a line of text in the lightbox to gather pages (docs/use-cases.md,
 * UC-6c): which line a tap means, what is picked, and what the panel says.
 * Pure; the state is in `use-text-gather.ts`.
 */
import { pagesText } from "@/lib/staging-suggestion-text"
import type {
  GatherAnswer,
  GatherBlock,
  GatherLine,
  GatherRequest,
  GatherSet,
  UndoableGather,
} from "@/lib/text-gather-types"

/**
 * The line a tap at `point` (shares of the image) means, or null. The tap lands
 * on it or within half a line's height, or within `reach` (a share of the
 * image's height) for a finger, which is wider than small print.
 */
export function tappedLine(
  boxes: ReadonlyArray<GatherLine["box"]>,
  point: { x: number; y: number },
  /** The image's width over its height. */
  shape: number,
  reach = 0,
): number | null {
  let best: { index: number; distance: number; area: number } | null = null
  boxes.forEach((box, index) => {
    // In shares of the height, so both directions measure the same.
    const width = box.width * shape
    const dx = Math.max(box.left - point.x, 0, point.x - box.left - box.width) * shape
    const dy = Math.max(box.top - point.y, 0, point.y - box.top - box.height)
    const distance = Math.hypot(dx, dy)
    if (distance > Math.max(Math.min(width, box.height) / 2, reach)) return
    const area = width * box.height
    if (!best || distance < best.distance || (distance === best.distance && area < best.area)) {
      best = { index, distance, area }
    }
  })
  return (best as { index: number } | null)?.index ?? null
}

/** A picked line, with its text as the person has it now. */
export interface PickedLine {
  line: number
  text: string
}

/** A tap on a line: picked, or let go when it was. */
export function togglePick(picks: readonly PickedLine[], line: number, text: string): PickedLine[] {
  return picks.some((p) => p.line === line) ? picks.filter((p) => p.line !== line) : [...picks, { line, text }]
}

export const pickedTexts = (picks: readonly PickedLine[]): string[] =>
  picks.map((p) => p.text.trim()).filter((text) => text !== "")

/** The answer that came with the page: one line, with its text as read. */
export function loadedAnswer(picks: readonly PickedLine[], lines: readonly GatherLine[]): GatherAnswer | null {
  if (picks.length !== 1) return null
  const line = lines[picks[0].line]
  return line && line.text === picks[0].text.trim() ? line.answer : null
}

/** What the person has chosen to move, on a set's page. */
export interface GatherChoice {
  unsorted: boolean
  /** Ids of the ticked sets. */
  sets: ReadonlySet<string>
}

export const takenSets = (answer: GatherAnswer, choice: GatherChoice): GatherSet[] =>
  answer.sets.filter((s) => s.blocked === null && choice.sets.has(s.id))

export function chosenCount(answer: GatherAnswer, choice: GatherChoice): number {
  return (choice.unsorted ? answer.unsorted.count : 0) + takenSets(answer, choice).reduce((n, s) => n + s.count, 0)
}

/** "Hent sidene" on a set's page. */
export function setRequest(
  noteSetId: string,
  fileId: string,
  texts: string[],
  answer: GatherAnswer,
  choice: GatherChoice,
): GatherRequest {
  return {
    fileId,
    texts,
    into: noteSetId,
    unsortedKey: choice.unsorted && answer.unsorted.count > 0 ? answer.unsorted.key : null,
    sets: takenSets(answer, choice).map(({ id, key }) => ({ id, key })),
    confirmed: false,
  }
}

/** "Nytt notesett" (`into` null) or "Legg i «…»" in the staging area. */
export function stagingRequest(
  fileId: string,
  texts: string[],
  answer: GatherAnswer,
  into: GatherSet | null,
): GatherRequest {
  return { fileId, texts, into: into?.id ?? null, unsortedKey: (into ?? answer.unsorted).key, sets: [], confirmed: false }
}

/** The question before a large move: how many pages, and from where. */
export interface GatherQuestion {
  pages: number
  from: string
  /** The sets that lose pages, to show them. */
  sets: GatherSet[]
}

const list = new Intl.ListFormat("nb", { type: "conjunction" })

const unsortedText = (count: number) => `${count} ${count === 1 ? "usortert" : "usorterte"}`

function fromText(unsorted: number, sets: ReadonlyArray<{ title: string; count: number }>): string {
  return list.format([
    ...(unsorted > 0 ? [unsortedText(unsorted)] : []),
    ...sets.map((s) => `${s.count} fra «${s.title}»`),
  ])
}

export function gatherQuestion(answer: GatherAnswer, request: GatherRequest, onSet: boolean): GatherQuestion {
  const into = onSet ? null : answer.sets.find((s) => s.id === request.into)
  const unsorted = request.unsortedKey === null ? 0 : (into ?? answer.unsorted).count
  const taken = answer.sets.filter((s) => request.sets.some((r) => r.id === s.id))
  return {
    pages: unsorted + taken.reduce((n, s) => n + s.count, 0),
    from: fromText(unsorted, taken),
    sets: taken,
  }
}

/** Why the text gathers nothing yet, or null when it does. */
export function refusalText(answer: GatherAnswer, texts: string[]): string | null {
  if (answer.verdict === "weak") {
    const what = texts.length === 1 ? `«${texts[0]}» sier` : "Tekstene sier"
    return `${what} ikke hvilken sang det er. Trykk på en linje til, for eksempel tittelen.`
  }
  if (answer.verdict === "common") {
    const where = answer.otherSets === answer.songs ? `${answer.songs} andre notesett` : `${answer.songs} andre sanger`
    return `Finnes i ${where}. Trykk på en linje til.`
  }
  return null
}

/** How many pages fit outside the set, with those that cannot be taken. */
export function outsideText(answer: GatherAnswer, texts: string[]): string {
  const count = answer.unsorted.count + answer.sets.reduce((n, s) => n + s.count, 0)
  if (count === 0) return `Ingen andre sider har ${texts.length === 1 ? "denne teksten" : "disse tekstene"}.`
  return `${pagesText(count)} utenfor dette notesettet`
}

export const ownText = (own: number): string | null =>
  own > 0 ? `${pagesText(own)} i dette notesettet har også teksten.` : null

const BLOCKED: Record<GatherBlock, string> = {
  reviewed: "alle sidene er vurdert",
  published: "publisert",
  uploading: "lastes opp nå",
  processing: "behandles nå",
  "whole-set": "hele notesettet har teksten, bruk Slå sammen",
}
export const blockedText = (blocked: GatherBlock): string => BLOCKED[blocked]

/** "14 sider hentet hit: 9 usorterte og 5 fra «Polar Express»." */
export function gatheredText(gather: Pick<UndoableGather, "moved" | "unsorted" | "from">): string {
  return `${pagesText(gather.moved)} hentet hit: ${fromText(gather.unsorted, gather.from)}.`
}
