import type { PartChangeWhy } from "@/lib/external/types"
import type { SyncChanges } from "./external-sync"

/**
 * The words of the question before a sync (`sync-confirm.tsx`): what goes up,
 * and on a re-sync which voices are replaced and what changed in each
 * (docs/use-cases.md, *Synchronize to the archive*). Pure, so the texts are
 * tested here and the component only prints them.
 */

/** A part key as the director reads it: the cover and the score have keys
 *  of their own. */
export function partName(key: string): string {
  return key === "cover" ? "Forside" : key === "score" ? "Partitur" : key
}

/** Something is in the entry already: only the difference goes up. */
export function isResync(changes: SyncChanges): boolean {
  return changes.unchanged > 0 || changes.changed.length > 0
}

/** "A", "A og B", "A, B og C". */
export function joinNames(names: ReadonlyArray<string>): string {
  if (names.length <= 1) return names.join("")
  return `${names.slice(0, -1).join(", ")} og ${names[names.length - 1]}`
}

function pagesText(places: ReadonlyArray<number>): string {
  return `side ${joinNames(places.map(String))}`
}

function pageCount(n: number): string {
  return n === 1 ? "1 side" : `${n} sider`
}

/**
 * What changed in a replaced voice, as the end of "<voice>: ...". A page
 * number is the page's place in the voice as the set's page shows it.
 */
export function whyText(why: PartChangeWhy | undefined): string {
  if (!why) return "en eller flere sider er endret"
  const one = (places: ReadonlyArray<number>) => places.length === 1
  const pages = [
    why.rescanned
      ? `${pagesText(why.rescanned)} er byttet ut med ${one(why.rescanned) ? "en annen skanning" : "andre skanninger"}`
      : null,
    why.edited ? `${pagesText(why.edited)} er endret` : null,
    why.added ? `${pagesText(why.added)} er ${one(why.added) ? "ny" : "nye"}` : null,
    why.removed ? `${pageCount(why.removed)} er tatt ut` : null,
  ].filter((text): text is string => text !== null)
  const swapped = why.swapped ? `side ${why.swapped[0]} og ${why.swapped[1]} har byttet plass` : null
  const order = !why.reordered
    ? null
    : pages.length > 0
      ? (swapped ?? "sidene har ny rekkefølge")
      : `samme sider i ny rekkefølge${swapped ? ` (${swapped})` : ""}`
  const parts = [
    ...pages,
    order,
    why.count ? `har nå ${pageCount(why.count.now)}, filen i Styreportalen har ${why.count.before}` : null,
    why.unknown ? "en eller flere sider er endret" : null,
    why.renamed ? "nytt filnavn" : null,
  ].filter((text): text is string => text !== null)
  return parts.length > 0 ? parts.join(", ") : "en eller flere sider er endret"
}

/** One line of "Dette erstattes i Styreportalen": the voices that share a reason. */
export interface ReplacedLine {
  names: string[]
  reason: string
}

/**
 * The replaced voices, one line per reason, in the order the voices come.
 * Voices with the same reason share a line, so a set where many voices only
 * changed order does not give one line each. Null for a check stored before
 * the reasons were (no `why`): the question then only counts.
 */
export function replacedLines(changes: SyncChanges): ReplacedLine[] | null {
  const { why } = changes
  if (!why) return null
  const lines: ReplacedLine[] = []
  for (const key of changes.changed) {
    const reason = whyText(why[key])
    const name = changes.names?.[key] ?? partName(key)
    const line = lines.find((l) => l.reason === reason)
    if (line) line.names.push(name)
    else lines.push({ names: [name], reason })
  }
  return lines
}

/** "Ny stemme: Horn 3." for the voices a re-sync adds, or null with none. */
export function addedLine(changes: SyncChanges): string | null {
  if (changes.added.length === 0) return null
  const names = changes.added.map((key) => changes.names?.[key] ?? partName(key))
  return `${names.length === 1 ? "Ny stemme" : "Nye stemmer"}: ${joinNames(names)}.`
}

function unchangedText(changes: SyncChanges): string {
  return changes.unchanged === 1
    ? "1 stemme er uendret og blir liggende."
    : `${changes.unchanged} stemmer er uendret og blir liggende.`
}

/** The closing line of a re-sync whose voices are named above it. */
export function resyncCountLine(changes: SyncChanges): string {
  const sent = changes.added.length + changes.changed.length
  const lead = `Bare endringene lastes opp (${sent === 1 ? "1 fil" : `${sent} filer`}).`
  return changes.unchanged > 0 ? `${lead} ${unchangedText(changes)}` : lead
}

/** One line for what goes up: a count, not a list. */
export function sentLine(changes: SyncChanges, sent: number, leftOut: boolean): string {
  const files = sent === 1 ? "1 fil" : `${sent} filer`
  if (!isResync(changes)) {
    return leftOut ? `Resten lastes opp (${files}).` : `Alle ${files} lastes opp.`
  }
  const unchanged = unchangedText(changes)
  const parts = [
    changes.added.length > 0 ? `${changes.added.length} ny${changes.added.length === 1 ? "" : "e"}` : null,
    changes.changed.length > 0 ? `${changes.changed.length} erstattes med ny versjon` : null,
  ].filter(Boolean)
  return sent === 0
    ? unchanged
    : `Bare endringene lastes opp (${files}: ${parts.join(", ")}). ${unchanged}`
}
