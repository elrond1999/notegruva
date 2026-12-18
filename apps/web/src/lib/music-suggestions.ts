/**
 * Suggestions by music: a stored match that did not place its page
 * (`music_matches` with no `placed_at`) is shown in the staging area as a
 * suggestion with the reason "samme musikk" (docs/spec, *Matching by
 * music*). Only for an org with the `music` flag: remove the flag and the
 * suggestions are gone. A match stored under today's level for a suggestion
 * (`MUSIC_SUGGEST`, raised from 8 to 15 on 2026-12-11) is not shown.
 */
import { db } from "@/db/index"
import { musicMatches, noteSets, stagingSuggestionDismissals } from "@/db/schema"
import { orgHasFeature } from "@/lib/org-features"
import { setsThatTakePages } from "@/lib/pickable-sets"
import { MUSIC_SUGGEST, suggestedSets } from "@notegruva/core/music"
import type { PageSuggestion } from "@notegruva/core/pipeline"
import { and, eq, gte, inArray, isNull } from "drizzle-orm"

/**
 * The sets each of these staged pages may belong to by its music. `pages`
 * are the ones with no suggestion from their text: a text suggestion wins.
 * As for any suggestion, a set the page was moved out of, a set someone
 * answered "Ikke her" for, and a set that takes no pages now are left out.
 */
export async function suggestByMusic(
  orgId: string,
  pages: Array<{ id: string; movedFrom: string | null }>,
): Promise<PageSuggestion[]> {
  if (pages.length === 0) return []
  const ids = pages.map((p) => p.id)
  const matches = await db
    .select({
      fileId: musicMatches.fileId,
      setId: musicMatches.noteSetId,
      score: musicMatches.score,
      nextSetId: musicMatches.nextNoteSetId,
      nextScore: musicMatches.nextScore,
    })
    .from(musicMatches)
    .where(and(eq(musicMatches.orgId, orgId), inArray(musicMatches.fileId, ids), isNull(musicMatches.placedAt), gte(musicMatches.score, MUSIC_SUGGEST)))
  // The flag is asked last: most orgs have no match to show, and need no lookup.
  if (matches.length === 0 || !(await orgHasFeature(orgId, "music"))) return []

  const named = [...new Set(matches.flatMap((m) => suggestedSets(m)))]
  const [open, dismissed] = await Promise.all([
    db
      .select({ id: noteSets.id })
      .from(noteSets)
      .where(and(setsThatTakePages(orgId), inArray(noteSets.id, named))),
    db
      .select({ fileId: stagingSuggestionDismissals.fileId, noteSetId: stagingSuggestionDismissals.noteSetId })
      .from(stagingSuggestionDismissals)
      .where(and(eq(stagingSuggestionDismissals.orgId, orgId), inArray(stagingSuggestionDismissals.fileId, ids))),
  ])
  const takes = new Set(open.map((s) => s.id))
  const refused = new Set(dismissed.map((d) => `${d.fileId} ${d.noteSetId}`))
  const movedFrom = new Map(pages.map((p) => [p.id, p.movedFrom]))
  const byPage = new Map(matches.map((m) => [m.fileId, m]))
  // In the order the pages were given, as the text suggestions are.
  return pages.flatMap((page): PageSuggestion[] => {
    const match = byPage.get(page.id)
    if (match === undefined) return []
    const setIds = suggestedSets(match).filter(
      (setId) => takes.has(setId) && movedFrom.get(page.id) !== setId && !refused.has(`${page.id} ${setId}`),
    )
    return setIds.length > 0 ? [{ pageId: page.id, setIds, reason: { kind: "music" } }] : []
  })
}

/** Whether every one of these pages has a music match, not yet placed, that names this set. */
export async function isMusicSuggestion(orgId: string, fileIds: string[], noteSetId: string): Promise<boolean> {
  if (fileIds.length === 0) return false
  const matches = await db
    .select({
      fileId: musicMatches.fileId,
      setId: musicMatches.noteSetId,
      score: musicMatches.score,
      nextSetId: musicMatches.nextNoteSetId,
      nextScore: musicMatches.nextScore,
    })
    .from(musicMatches)
    .where(and(eq(musicMatches.orgId, orgId), inArray(musicMatches.fileId, fileIds), isNull(musicMatches.placedAt), gte(musicMatches.score, MUSIC_SUGGEST)))
  const naming = new Set(matches.filter((m) => suggestedSets(m).includes(noteSetId)).map((m) => m.fileId))
  return fileIds.every((id) => naming.has(id))
}
