/**
 * The persisted voice summary on `note_sets.voice_summary`.
 *
 * The set's own page computes voice completeness live from every page
 * (`computeVoiceValidationSummary`), which is the right thing while the
 * director is editing. The home page and the files view cannot afford to load
 * every page of every set, yet they need to tell "Mangler stemmer" from "Klar
 * til godkjenning" (lib/note-set-status.ts). So the same computation is run
 * once on the server whenever the voices can have changed, and its gist is
 * stored on the set:
 *
 *  - at the end of every analysis (lib/run-analyze.ts), and
 *  - after every manual voice edit on the set's page (notesett/[id]/actions.ts),
 *
 * through `refreshVoiceSummary`. Both sides use the one function, so the list
 * can never disagree with the page. The summary also counts the pages with
 * no voice (`unplaced`), for the "5 ukategorisert" warning beside the
 * status. Sets analyzed before the column existed, and summaries stored
 * before `unplaced` did, are filled in by `backfillVoiceSummaries` at boot.
 */
import { db } from "@/db/index"
import { files, noteSets } from "@/db/schema"
import { and, eq, isNull, sql } from "drizzle-orm"
import {
  computeVoiceValidationSummary,
  type ExpectedInstrument,
  type VoiceValidationSummary,
} from "@/app/notesett/[id]/_components/voice-validation-summary"
import type { AssignedInstrument, PageEntry } from "@/app/_components/types"
import { parseVoiceSummary, summarizeVoices, type VoiceSummary } from "@/lib/note-set-status"
import { logger } from "@/lib/log"
import { dropMergedVoices, readMergedVoices } from "@/lib/voice-names"

const log = logger("pipeline")

export type { VoiceSummary }
export { summarizeVoices }

/**
 * The set's voices as its page shows them: the validation summary of the
 * pages in use (not ignored, not a duplicate of another page, see activePages
 * in note-set-detail.tsx), without the voices merged into another one. Null
 * when the set is gone.
 */
export async function loadVoiceValidation(noteSetId: string): Promise<VoiceValidationSummary | null> {
  const set = await db.query.noteSets.findFirst({
    where: eq(noteSets.id, noteSetId),
    columns: { expectedInstruments: true, mergedVoices: true },
  })
  if (!set) return null

  const rows = await db
    .select({
      id: files.id,
      originalName: files.originalName,
      sortOrder: files.sortOrder,
      pageCategory: files.pageCategory,
      assignedInstrument: files.assignedInstrument,
      cleanAnalysis: files.cleanAnalysis,
    })
    .from(files)
    .where(and(eq(files.noteSetId, noteSetId), isNull(files.ignoredAt), isNull(files.duplicateOfId)))
  return validateVoices(set, rows)
}

type VoiceRow = Pick<
  typeof files.$inferSelect,
  "id" | "originalName" | "sortOrder" | "pageCategory" | "assignedInstrument" | "cleanAnalysis"
>
type VoiceListRow = { expectedInstruments?: unknown; mergedVoices?: unknown }

/** `loadVoiceValidation` over rows in hand: the pages in use, and the set's own. */
function validateVoices(set: VoiceListRow, rows: readonly VoiceRow[]): VoiceValidationSummary {
  const pages: PageEntry[] = rows.map((r) => ({
    id: r.id,
    name: r.originalName,
    jobId: "",
    cleanStatus: "done",
    activeStage: null,
    sortOrder: r.sortOrder,
    pageCategory: r.pageCategory,
    assignedInstrument: (r.assignedInstrument as AssignedInstrument | null) ?? null,
    analysis: (r.cleanAnalysis as PageEntry["analysis"]) ?? undefined,
  }))

  const expected = dropMergedVoices(
    Array.isArray(set.expectedInstruments) ? (set.expectedInstruments as ExpectedInstrument[]) : null,
    readMergedVoices(set.mergedVoices),
  )
  return computeVoiceValidationSummary(expected, pages)
}

/** The summary of a set whose rows the caller holds: the end of an analysis
 *  (lib/run-analyze.ts), which stores it with the rest of its result. */
export function voiceSummaryFor(
  set: VoiceListRow,
  pages: ReadonlyArray<VoiceRow & Pick<typeof files.$inferSelect, "ignoredAt" | "duplicateOfId">>,
): VoiceSummary {
  return summarizeVoices(validateVoices(set, pages.filter((p) => p.ignoredAt === null && p.duplicateOfId === null)))
}

/**
 * Recompute the set's voice summary from its pages and store it. Returns the
 * summary, or null when it could not be computed; a failure here is logged and
 * never fails the caller, since the set's page still computes live.
 */
export async function refreshVoiceSummary(noteSetId: string): Promise<VoiceSummary | null> {
  try {
    const validation = await loadVoiceValidation(noteSetId)
    if (!validation) return null
    const summary = summarizeVoices(validation)

    await db
      .update(noteSets)
      .set({ voiceSummary: summary })
      .where(eq(noteSets.id, noteSetId))
    return summary
  } catch (err) {
    log.warn("voice summary refresh failed", { noteSetId, err: err instanceof Error ? err.message : String(err) })
    return null
  }
}

/** Read the stored summary off a note set row. */
export function voiceSummaryOf(row: { voiceSummary: unknown }): VoiceSummary | null {
  return parseVoiceSummary(row.voiceSummary)
}

/**
 * Fill in the summary for finished sets that have none (analyzed before the
 * column existed), or whose summary was stored before it counted the pages
 * with no voice (`unplaced`). Run once at boot, fire-and-forget; after the
 * first pass it finds nothing. Several machines booting at once may each do
 * it, which only costs duplicate work: the writes are identical.
 */
export async function backfillVoiceSummaries(): Promise<number> {
  const rows = await db
    .select({ id: noteSets.id })
    .from(noteSets)
    .where(
      and(
        eq(noteSets.pipelineStatus, "done"),
        // Also true for a null column: `null -> 'unplaced'` is null.
        sql`${noteSets.voiceSummary} -> 'unplaced' IS NULL`,
      ),
    )
  for (const row of rows) await refreshVoiceSummary(row.id)
  return rows.length
}
