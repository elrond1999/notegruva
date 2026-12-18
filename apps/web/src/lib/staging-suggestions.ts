/**
 * Where an unsorted page may belong: the org's note sets that have the
 * page's catalog number or the title it reads (`suggestSetsForStagedPages`
 * in core). Worked out each time the staging area or a set's page loads, so
 * a set that analysis has just named shows its pages at once; only "Ikke
 * her" is stored. See docs/spec.md, *Unsorted pages* → *Suggestions*.
 */
import { db } from "@/db/index"
import { files, noteSets, stageRuns, stagingSuggestionDismissals } from "@/db/schema"
import { stagingSetsNotYetNoteSets } from "@/lib/staging-sets"
import { voiceNameId, type VoiceIdentity } from "@/lib/voice-names"
import { setsThatTakePages } from "@/lib/pickable-sets"
import { labelColumns, resolveSetLabels } from "@/lib/set-labels"
import { brokenTitle } from "@/lib/set-title"
import {
  suggestSetsForStagedPages,
  type PageSuggestion,
  type StagedPageEvidence,
  type SuggestableSet,
} from "@notegruva/core/pipeline"
import { DASHED_CATALOG_SHAPE, FOOTER_BAND, footerFingerprints, marginFingerprints, type MarginLine } from "@notegruva/parser"
import { and, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm"

/** A staged page as the suggestions read it. */
export interface StagedPageFacts extends StagedPageEvidence {
  /** The set a person moved the page out of: never suggested back. */
  movedFrom: string | null
}

const dismissalKey = (fileId: string, noteSetId: string) => `${fileId} ${noteSetId}`

/**
 * The lines of a page's stored OCR that `footerFingerprints` can read a
 * catalog number from: the footer band, and a line anywhere with the dashed
 * shape C. L. Barnhouse prints under the title. Only these are loaded, not
 * the whole page.
 */
const CATALOG_LINES = `$[*] ? (@.centerY >= $min || @.text like_regex ${JSON.stringify(DASHED_CATALOG_SHAPE)})`

/** The catalog numbers and store order numbers printed on the pages of
 *  each of the org's note sets. */
async function loadSetPrintIds(orgId: string): Promise<Map<string, string[]>> {
  const rows = await db
    .select({
      noteSetId: files.noteSetId,
      pageHeight: sql<number | null>`(${stageRuns.result}->>'pageHeight')::float`,
      margin: sql<MarginLine[] | null>`${stageRuns.result}->'marginLines'`,
      footer: sql<Array<{ text: string; centerY: number }> | null>`jsonb_path_query_array(
        ${stageRuns.result}->'rawLines',
        ${CATALOG_LINES}::jsonpath,
        jsonb_build_object('min', (${stageRuns.result}->>'pageHeight')::float * ${FOOTER_BAND}::float)
      )`,
    })
    .from(files)
    .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
    .innerJoin(
      stageRuns,
      and(eq(stageRuns.fileId, files.id), eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done")),
    )
    .where(
      and(
        eq(noteSets.orgId, orgId),
        isNull(files.ignoredAt),
        notInArray(files.noteSetId, stagingSetsNotYetNoteSets(orgId)),
      ),
    )
  const bySet = new Map<string, Set<string>>()
  for (const row of rows) {
    const catalogs = footerFingerprints(row.footer ?? [], row.pageHeight ?? 0).filter((fp) => fp.startsWith("cat:"))
    catalogs.push(...marginFingerprints(row.margin ?? []))
    if (catalogs.length === 0) continue
    const set = bySet.get(row.noteSetId) ?? new Set<string>()
    for (const fp of catalogs) set.add(fp)
    bySet.set(row.noteSetId, set)
  }
  return new Map([...bySet].map(([id, set]) => [id, [...set]]))
}

/**
 * The sets a staged page may be suggested for: every note set of the org,
 * except staging sets that are no note sets yet and sets the Styreportalen
 * sync holds (they take no pages until it ends). A set analysis has not
 * named yet goes by the OCR title grouping gave it.
 */
async function loadSuggestableSets(orgId: string, withPrintIds: boolean, withVoices: boolean): Promise<SuggestableSet[]> {
  const [rows, catalogs] = await Promise.all([
    db
      .select({
        ...labelColumns,
        ingestTitle: noteSets.ingestTitle,
        expectedInstruments: noteSets.expectedInstruments,
      })
      .from(noteSets)
      .where(setsThatTakePages(orgId)),
    withPrintIds ? loadSetPrintIds(orgId) : Promise.resolve(new Map<string, string[]>()),
  ])
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)
  const [labels, assigned] = await Promise.all([
    resolveSetLabels(orgId, rows),
    withVoices ? db.selectDistinct({ noteSetId: files.noteSetId, voice: files.assignedInstrument })
      .from(files)
      .where(and(
        inArray(files.noteSetId, ids),
        eq(files.status, "done"),
        isNull(files.ignoredAt),
        isNull(files.duplicateOfId),
        isNotNull(files.assignedInstrument),
      )) : [],
  ])
  const bySet = new Map<string, VoiceIdentity[]>()
  for (const row of assigned) {
    const voice = row.voice as VoiceIdentity | null
    if (!voice?.name) continue
    const voices = bySet.get(row.noteSetId) ?? []
    voices.push(voice)
    bySet.set(row.noteSetId, voices)
  }
  return rows.map((row) => {
    const label = labels.get(row.id)
    const expected = Array.isArray(row.expectedInstruments) ? row.expectedInstruments as VoiceIdentity[] : []
    const voices = [...expected, ...(bySet.get(row.id) ?? [])]
    return {
      id: row.id,
      title: label?.title ?? (brokenTitle(row.ingestTitle) ? null : row.ingestTitle),
      arrangers: label?.arranger ?? [],
      composers: label?.composer ?? [],
      voiceIds: [...new Set(voices.filter((voice) => voice?.name).map(voiceNameId))],
      printIds: catalogs.get(row.id) ?? [],
    }
  })
}

async function loadDismissals(orgId: string): Promise<Set<string>> {
  const rows = await db
    .select({ fileId: stagingSuggestionDismissals.fileId, noteSetId: stagingSuggestionDismissals.noteSetId })
    .from(stagingSuggestionDismissals)
    .where(eq(stagingSuggestionDismissals.orgId, orgId))
  return new Set(rows.map((r) => dismissalKey(r.fileId, r.noteSetId)))
}

/** The sets each staged page may belong to. Pages with none are left out. */
export async function suggestPlaces(orgId: string, pages: StagedPageFacts[]): Promise<PageSuggestion[]> {
  if (pages.length === 0) return []
  // The print ids of every set are read only when a staged page has one.
  const withPrintIds = pages.some((p) => p.fingerprints.some((fp) => fp.startsWith("cat:") || fp.startsWith("order:")))
  const withVoices = pages.some((page) => page.voiceIds?.length)
  const [sets, dismissed] = await Promise.all([loadSuggestableSets(orgId, withPrintIds, withVoices), loadDismissals(orgId)])
  const movedFrom = new Map(pages.map((p) => [p.id, p.movedFrom]))
  return suggestSetsForStagedPages(
    pages,
    sets,
    (pageId, setId) => movedFrom.get(pageId) === setId || dismissed.has(dismissalKey(pageId, setId)),
  )
}

/**
 * "Ikke her": these pages are not suggested for this set again. Only the
 * org's own pages and set; pages already placed are skipped, since there is
 * nothing left to suggest for them.
 */
export async function dismissSuggestions(orgId: string, fileIds: string[], noteSetId: string): Promise<number> {
  if (fileIds.length === 0) return 0
  const set = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: { id: true },
  })
  if (!set) return 0
  const staged = await db
    .select({ id: files.id })
    .from(files)
    .where(and(inArray(files.id, fileIds), inArray(files.noteSetId, stagingSetsNotYetNoteSets(orgId))))
  if (staged.length === 0) return 0
  await db
    .insert(stagingSuggestionDismissals)
    .values(staged.map((row) => ({ fileId: row.id, noteSetId, orgId })))
    .onConflictDoNothing()
  return staged.length
}
