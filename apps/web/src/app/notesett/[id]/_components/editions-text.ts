/** Words and rules of the line that links two editions of one song
 *  (editions-line.tsx, lib/edition-split.ts). */
import type { LinkedEdition } from "@/lib/editions"

/** The line up to the link. */
export function editionText(relation: LinkedEdition["relation"]): string {
  return relation === "to"
    ? "En annen utgave av stykket er lagt i et eget notesett:"
    : "Dette er en egen utgave av stykket. Sidene kom sammen med"
}

/** "Slå sammen igjen": the set split off goes back into the one it came from,
 *  whichever of the two pages the button is on. */
export function mergeBack(setId: string, edition: LinkedEdition): { sourceId: string; targetId: string } {
  return edition.relation === "to"
    ? { sourceId: edition.id, targetId: setId }
    : { sourceId: setId, targetId: edition.id }
}

/** Why it cannot be merged back now, or null. The set that goes away must not be
 *  in the middle of its analysis. */
export function mergeBackDisabled(edition: LinkedEdition, thisSetBusy: boolean): string | null {
  const busy = edition.relation === "to" ? !edition.settled : thisSetBusy
  return busy ? "Vent til notesettet er ferdig behandlet" : null
}
