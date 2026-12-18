import { cache } from "react"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import { db } from "@/db/index"
import { files, noteSets, stageRuns } from "@/db/schema"
import { brokenTitle, displayCredits, setTitleForDisplay } from "./set-title"
import { parseSplitSuggestion, sharedSourceTitle } from "./split-suggestion"

type Metadata = Pick<typeof noteSets.$inferSelect, "id" | "title" | "titleManual" | "typedFields" | "arranger" | "composer" | "createdAt"> & { fileCount: number }

/** Recover unreadable automatic titles in one batch. Only header text from
 * affected sets is needed. No OCR contents are returned to the client. */
// The archive, picker and suggestions can render in the same request.
const recoverTitles = cache(async (orgId: string, key: string) => {
  const ids: string[] = JSON.parse(key)
  const titles = new Map<string, string | null>()
  if (!ids.length) return titles
  const [sets, pages] = await Promise.all([
    db.select({ id: noteSets.id, title: noteSets.title, titleManual: noteSets.titleManual,
      split: noteSets.splitSuggestion }).from(noteSets)
      .where(and(eq(noteSets.orgId, orgId), inArray(noteSets.id, ids))),
    db.select({ set: files.noteSetId, id: files.id, originalName: files.originalName,
      duplicateOfId: files.duplicateOfId,
      ocrText: sql<string>`coalesce(left(${stageRuns.result}->>'ocrText', 2048), '')` })
      .from(files).innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
      .leftJoin(stageRuns, and(eq(stageRuns.fileId, files.id), eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done")))
      .where(and(eq(noteSets.orgId, orgId), inArray(files.noteSetId, ids), eq(files.status, "done"), isNull(files.ignoredAt)))
      .orderBy(stageRuns.updatedAt),
  ])
  const bySet = new Map<string, typeof pages>()
  const extracts = new Map(pages.map(page => [page.id, page]))
  for (const page of extracts.values()) {
    if (!page.set) continue
    const group = bySet.get(page.set) ?? []
    group.push(page)
    bySet.set(page.set, group)
  }
  for (const set of sets) {
    const group = bySet.get(set.id) ?? []
    const common = sharedSourceTitle(parseSplitSuggestion(set.split), group, extracts)
    titles.set(set.id, setTitleForDisplay(set, group, common))
  }
  return titles
})

const date = new Intl.DateTimeFormat("nb-NO", { dateStyle: "short", timeZone: "Europe/Oslo" })

export async function resolveSetLabels(orgId: string, rows: Metadata[]) {
  const suspect = rows.filter(r => !r.titleManual && !r.typedFields?.includes("title") && brokenTitle(r.title))
  const titles = await recoverTitles(orgId, JSON.stringify(suspect.map(s => s.id).sort()))
  return new Map(rows.map(row => [row.id, {
    title: titles.has(row.id) ? titles.get(row.id) ?? null : row.title,
    ...displayCredits(row),
    detail: `${row.fileCount} ${row.fileCount === 1 ? "side" : "sider"} · lagt til ${date.format(row.createdAt)}`,
  }]))
}

export const labelColumns = {
  id: noteSets.id, title: noteSets.title, titleManual: noteSets.titleManual, typedFields: noteSets.typedFields,
  arranger: noteSets.arranger, composer: noteSets.composer, createdAt: noteSets.createdAt,
  // Qualify the outer id explicitly. Drizzle otherwise strips the table
  // from column references in a single-table projection.
  fileCount: sql<number>`(select count(*)::int from ${files} f where f.note_set_id = ${noteSets}.id and f.ignored_at is null)`,
}

export async function loadSetLabels(orgId: string, ids: string[]) {
  const rows = ids.length ? await db.select(labelColumns).from(noteSets)
    .where(and(eq(noteSets.orgId, orgId), inArray(noteSets.id, ids))) : []
  return resolveSetLabels(orgId, rows)
}

export async function resolveSingleTitle(orgId: string, id: string,
  set: Pick<Metadata, "title" | "titleManual" | "typedFields">) {
  if (set.titleManual || set.typedFields?.includes("title") || !brokenTitle(set.title)) return set.title
  const labels = await recoverTitles(orgId, JSON.stringify([id]))
  return labels.get(id) ?? null
}
