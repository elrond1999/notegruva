/**
 * The manual action log (docs/spec.md, *Manual action log*): one row in
 * `manual_actions` for everything a member does by hand to a note set or its
 * pages. Read later, in bulk, to find what people keep doing that the
 * pipeline could do for them.
 *
 * A server action calls `observe` before it changes anything and
 * `recordManualAction` once the change is in:
 *
 *   const seen = await observe(noteSetId, [fileId])
 *   ... the change ...
 *   await recordManualAction({ action: "page.ignore", orgId, noteSetId, fileIds: [fileId], seen })
 *
 * `observe` copies what the pipeline had read (the analysis' answer, the top
 * OCR lines), because a re-run overwrites that and a delete removes it.
 * Neither call ever throws: the log must not cost a member their edit.
 *
 * A row says what was done, never who did it. Do not add the member's email,
 * user id or a hash of one, here or in `after` (the owner's decision for the
 * data processing agreement, 2026-11-12).
 * `src/test/manual-action-coverage.test.ts` fails on a server action that
 * records nothing.
 */
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm"
import { db } from "@/db/index"
import { files, manualActions, noteSets, stageRuns } from "@/db/schema"
import { topOcrLines } from "@/lib/custom-voice"
import { createId } from "@/lib/ids"
import { logger } from "@/lib/log"

const log = logger("manual-actions")

/** Every action the log knows. `set.*` is about the whole set, `page.*` and
 *  `pages.*` about the pages in `file_ids`, `voice.*` about one voice. */
export const MANUAL_ACTIONS = [
  "set.metadata.edit",
  "set.expected-voices.edit",
  "set.cover.set",
  "set.approve",
  "set.unapprove",
  "set.keep-as-new",
  "set.merge",
  "set.split.apply",
  "set.split.dismiss",
  "set.move-to-staging",
  "set.delete",
  "set.reanalyze",
  "set.reextract",
  "set.abort",
  "set.feedback",
  "page.category.set",
  "page.voice.set",
  "page.voice.unassign",
  "page.reset-to-auto",
  "page.reorder",
  "page.ignore",
  "page.unignore",
  "page.verdict.set",
  "page.rescan.set",
  "page.duplicate.unlink",
  "page.duplicate.swap",
  "page.image.edit",
  "page.ocr.rerun",
  "page.delete",
  "pages.move",
  "pages.move-to-staging",
  "pages.place",
  "pages.gather",
  "pages.gather.undo",
  "pages.suggestion.dismiss",
  "pages.retry",
  "pages.ocr.rerun",
  "voice.create",
  "voice.remove",
  "voice.rename",
  "voice.merge",
] as const

export type ManualAction = (typeof MANUAL_ACTIONS)[number]

/** Pages copied in full per row. A move of a whole scan batch names more;
 *  the row still lists every id in `file_ids`. */
const MAX_OBSERVED_PAGES = 50
const OCR_LINES = 5
const OCR_LINE_MAX = 200

type Source = "auto" | "manual" | null

interface SetState {
  title: string | null
  composer: string[] | null
  lyricist: string[] | null
  arranger: string[] | null
  recordingArtist: string[] | null
  coverFileId: string | null
  pipelineStatus: string
  reviewReason: string | null
  approvedAt: string | null
  createdAt: string
}

interface PageState {
  id: string
  sortOrder: number
  pageCategory: string | null
  pageCategorySource: Source
  assignedInstrument: unknown
  assignedInstrumentSource: Source
  ignoredAt: string | null
  ignoredSource: Source
  duplicateOfId: string | null
  voiceUnassignedAt: string | null
  rescanRequestedAt: string | null
  pageApprovedAt: string | null
  /** A person dragged the page to its place in the voice (lib/page-order.ts). */
  orderManual: boolean
  createdAt: string
}

interface MachineView {
  /** The latest analysis' answer for the set, without its per-page list.
   *  Only on an action about the whole set: a page action would repeat it
   *  on every row. */
  set: Record<string, unknown> | null
  /** By page id: the analysis' answer for the page and its top OCR lines. */
  pages: Record<string, { analysis: unknown; ocrTop: string[] }>
}

/** What `observe` saw: the state to log as `before` and `machine`. */
export interface Observed {
  set: SetState | null
  pages: PageState[]
  /** Pages the set had, whatever the action named. */
  pagesTotal: number
  machine: MachineView
}

const iso = (d: Date | null) => d?.toISOString() ?? null
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

/**
 * The latest analysis' answer: the set's part for an action about the whole
 * set, else the entries of the named pages. Cut down in the database, so a
 * page action never loads the answers for every page of the set.
 */
async function readAnalysis(noteSetId: string, pageIds: string[]): Promise<MachineView["set"] | Map<string, unknown>> {
  const latest = and(eq(stageRuns.noteSetId, noteSetId), eq(stageRuns.stage, "analyze"), isNull(stageRuns.fileId))
  if (pageIds.length === 0) {
    const [row] = await db
      .select({ set: sql<unknown>`${stageRuns.result} - 'pages'` })
      .from(stageRuns)
      .where(latest)
      .limit(1)
    return isRecord(row?.set) ? row.set : null
  }
  const ids = sql.join(pageIds.map((id) => sql`${id}`), sql`, `)
  const [row] = await db
    .select({
      pages: sql<unknown>`(
        select jsonb_agg(p) from jsonb_array_elements(
          case when jsonb_typeof(${stageRuns.result} -> 'pages') = 'array' then ${stageRuns.result} -> 'pages' else '[]'::jsonb end
        ) p where p ->> 'fileId' in (${ids})
      )`,
    })
    .from(stageRuns)
    .where(latest)
    .limit(1)
  const byPage = new Map<string, unknown>()
  if (Array.isArray(row?.pages)) {
    for (const page of row.pages) {
      if (isRecord(page) && typeof page.fileId === "string") byPage.set(page.fileId, page)
    }
  }
  return byPage
}

/**
 * The set and the named pages as they are now, with what the pipeline read.
 * Call it before the change. Null when it could not be read; the action goes
 * on and its row is written without a `before`.
 */
export async function observe(noteSetId: string, fileIds: string[] = []): Promise<Observed | null> {
  try {
    const pageIds = [...new Set(fileIds)].slice(0, MAX_OBSERVED_PAGES)
    const set = await db.query.noteSets.findFirst({
      where: eq(noteSets.id, noteSetId),
      columns: {
        title: true,
        composer: true,
        lyricist: true,
        arranger: true,
        recordingArtist: true,
        coverFileId: true,
        pipelineStatus: true,
        reviewReason: true,
        approvedAt: true,
        createdAt: true,
      },
    })
    const [{ total }] = await db.select({ total: count() }).from(files).where(eq(files.noteSetId, noteSetId))
    const analysis = await readAnalysis(noteSetId, pageIds)
    const analysisByPage = analysis instanceof Map ? analysis : new Map<string, unknown>()

    const pageRows =
      pageIds.length > 0
        ? await db
            .select({
              id: files.id,
              sortOrder: files.sortOrder,
              pageCategory: files.pageCategory,
              pageCategorySource: files.pageCategorySource,
              assignedInstrument: files.assignedInstrument,
              assignedInstrumentSource: files.assignedInstrumentSource,
              ignoredAt: files.ignoredAt,
              ignoredSource: files.ignoredSource,
              duplicateOfId: files.duplicateOfId,
              voiceUnassignedAt: files.voiceUnassignedAt,
              rescanRequestedAt: files.rescanRequestedAt,
              pageApprovedAt: files.pageApprovedAt,
              cleanAnalysis: files.cleanAnalysis,
              createdAt: files.createdAt,
            })
            .from(files)
            .where(and(inArray(files.id, pageIds), eq(files.noteSetId, noteSetId)))
        : []
    const extracts =
      pageRows.length > 0
        ? await db
            // Only what `topOcrLines` reads, not the whole OCR result.
            .select({
              fileId: stageRuns.fileId,
              lines: sql<unknown>`${stageRuns.result} -> 'lines'`,
              ocrText: sql<unknown>`${stageRuns.result} -> 'ocrText'`,
            })
            .from(stageRuns)
            .where(and(eq(stageRuns.stage, "extract"), inArray(stageRuns.fileId, pageRows.map((p) => p.id))))
        : []
    const extractById = new Map(extracts.map(({ fileId, ...extract }) => [fileId, extract]))

    const machinePages: MachineView["pages"] = {}
    for (const page of pageRows) {
      machinePages[page.id] = {
        analysis: analysisByPage.get(page.id) ?? null,
        ocrTop: topOcrLines(extractById.get(page.id), OCR_LINES).map((line) => line.slice(0, OCR_LINE_MAX)),
      }
    }

    return {
      set: set ? { ...set, approvedAt: iso(set.approvedAt), createdAt: set.createdAt.toISOString() } : null,
      pages: pageRows.map(({ cleanAnalysis, ...page }) => ({
        ...page,
        ignoredAt: iso(page.ignoredAt),
        voiceUnassignedAt: iso(page.voiceUnassignedAt),
        rescanRequestedAt: iso(page.rescanRequestedAt),
        pageApprovedAt: iso(page.pageApprovedAt),
        createdAt: page.createdAt.toISOString(),
        orderManual: isRecord(cleanAnalysis) && isRecord(cleanAnalysis.pageOrder) && cleanAnalysis.pageOrder.manual === true,
      })),
      pagesTotal: total,
      machine: { set: analysis instanceof Map ? null : analysis, pages: machinePages },
    }
  } catch (err) {
    log.warn("could not read the state before a manual action", { noteSetId, error: errorText(err) })
    return null
  }
}

export interface ManualActionInput {
  action: ManualAction
  orgId: string
  noteSetId: string
  fileIds?: string[]
  /** From `observe`, taken before the change. */
  seen?: Observed | null
  /** What the member chose: the action's input and its outcome. */
  after?: Record<string, unknown>
}

/** Write the action's row. Call it once the change is in. Never throws. */
export async function recordManualAction(input: ManualActionInput): Promise<void> {
  try {
    const seen = input.seen ?? null
    await db.insert(manualActions).values({
      id: createId(),
      orgId: input.orgId,
      noteSetId: input.noteSetId,
      action: input.action,
      fileIds: input.fileIds && input.fileIds.length > 0 ? input.fileIds : null,
      before: seen ? { set: seen.set, pages: seen.pages, pagesTotal: seen.pagesTotal } : null,
      after: input.after ?? null,
      machine: seen?.machine ?? null,
    })
  } catch (err) {
    log.warn("manual action not recorded", { action: input.action, noteSetId: input.noteSetId, error: errorText(err) })
  }
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : "Unknown error")
