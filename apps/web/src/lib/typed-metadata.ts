import { brokenTitle } from "./set-title"
/**
 * Title and credits a member typed on a set's page. `note_sets.typed_fields`
 * lists them, and a re-analysis leaves those fields alone: what a person
 * typed wins over what the pipeline reads (docs/spec.md, *Typed title and
 * credits*).
 */
import { and, eq } from "drizzle-orm"
import { sameTitle, type AnalyzeStageOutput } from "@notegruva/core/pipeline"
import { db } from "@/db/index"
import { titleOfEdition } from "@/lib/editions"
import type { DbOrTx } from "@/lib/move-once"
import { noteSets } from "@/db/schema"

export const TYPED_FIELDS = ["title", "composer", "lyricist", "arranger", "recordingArtist"] as const
export type TypedField = (typeof TYPED_FIELDS)[number]

export interface MetadataEdit {
  title?: string
  composer?: string[]
  lyricist?: string[]
  arranger?: string[]
  recordingArtist?: string[]
}

/**
 * The typed fields after an edit. An emptied title goes back to automatic,
 * since a set needs one; an emptied credit stays empty, because removing a
 * wrongly read name is a correction too.
 */
export function typedFieldsAfter(current: readonly TypedField[] | null, edit: MetadataEdit): TypedField[] {
  return TYPED_FIELDS.filter((field) => {
    if (edit[field] === undefined) return current?.includes(field) ?? false
    return field !== "title" || Boolean(edit.title?.trim())
  })
}

/** Saves what a member typed, and that a person typed it. */
export async function saveTypedMetadata(noteSetId: string, orgId: string, edit: MetadataEdit): Promise<void> {
  const where = and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId))
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ typedFields: noteSets.typedFields }).from(noteSets).where(where).for("update")
    if (!row) return
    await tx
      .update(noteSets)
      .set({
        // Named fields only: `edit` is the client's object as sent.
        title: edit.title,
        titleManual: edit.title === undefined ? undefined : Boolean(edit.title.trim()),
        composer: edit.composer,
        lyricist: edit.lyricist,
        arranger: edit.arranger,
        recordingArtist: edit.recordingArtist,
        typedFields: typedFieldsAfter(row.typedFields, edit),
        updatedAt: new Date(),
      })
      .where(where)
  })
}

interface StoredTitles {
  title: string | null
  ingestTitle: string | null
}

/**
 * Last-resort title when analysis found none on any page: the title batch
 * grouping read off the pages or the email subject (`ingest_title`), which
 * is stored normalized, so it is sentence-cased here. Only for a set that
 * has no title yet.
 */
function ingestTitleFallback(stored: StoredTitles): string {
  if (brokenTitle(stored.ingestTitle) || !stored.ingestTitle || !brokenTitle(stored.title)) return ""
  return stored.ingestTitle.charAt(0).toUpperCase() + stored.ingestTitle.slice(1)
}

/** Saves the title, credits and metadata an analysis read, except the fields a member typed. */
export async function saveAnalyzedMetadata(
  noteSetId: string,
  orgId: string,
  output: Pick<AnalyzeStageOutput, "title" | "credits" | "metadata">,
  on: DbOrTx = db,
  sourceTitle?: string | null,
): Promise<void> {
  const where = and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId))
  await on.transaction(async (tx) => {
    // Locked, so a title typed while the analysis ends is seen here or saved after.
    const [stored] = await tx
      .select({
        title: noteSets.title,
        ingestTitle: noteSets.ingestTitle,
        titleManual: noteSets.titleManual,
        typedFields: noteSets.typedFields,
        editionOfNoteSetId: noteSets.editionOfNoteSetId,
      })
      .from(noteSets)
      .where(where)
      .for("update")
    if (!stored) return
    const typed = new Set<TypedField>(stored.typedFields ?? [])
    const candidate = typed.has("title") || stored.titleManual ? ""
      : !brokenTitle(output.title) ? output.title
      : !brokenTitle(stored.title) ? ""
      : ingestTitleFallback(stored) || (output.title?.trim() || stored.title?.trim() ? sourceTitle : "")
    const title = titleOfEdition(candidate || "", stored)
    const { composers, lyricists, arrangers, recordingArtists } = output.credits
    const read = (field: TypedField, names: string[]) => (names.length > 0 && !typed.has(field) ? names : undefined)
    await tx
      .update(noteSets)
      .set({
        title: title || undefined,
        // A title that names another piece than before is new evidence for the
        // duplicate check (lib/note-set-duplicates.ts), which otherwise runs
        // once: a set checked under a wrong first title, or before its siblings
        // were named, gets checked again under this one.
        duplicateCheckedAt: title && !sameTitle(stored.title, title) ? null : undefined,
        composer: read("composer", composers),
        lyricist: read("lyricist", lyricists),
        arranger: read("arranger", arrangers),
        recordingArtist: read("recordingArtist", recordingArtists),
        metadata: Object.keys(output.metadata).length > 0 ? output.metadata : undefined,
        updatedAt: new Date(),
      })
      .where(where)
  })
}
