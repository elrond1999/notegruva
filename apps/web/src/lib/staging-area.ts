/**
 * The staging area (*Usorterte sider*, a tab on `/filer`): every page of the org
 * that is in no note set, because grouping had no strong enough signal to
 * place it, or because a person moved it out of a set. Each page sits in a
 * holder, the staging set of its batch (lib/staging-sets.ts); one section
 * per holder, oldest first, the order later batches sort them in. Pages that
 * may belong to a note set are shown apart, first, as suggestions
 * (lib/staging-suggestions.ts by what a page prints, lib/music-suggestions.ts
 * by its music). Read-only; see docs/spec.md, *Batch
 * ingestion* → *Unsorted pages*.
 */
import { db } from "@/db/index"
import { files, ingestBatches, noteSets, stageRuns } from "@/db/schema"
import { hasLiveOriginal } from "@/lib/original-scan"
import { confirmedScanCutPages, isScanCut } from "@/lib/scan-cut-rules"
import { readPageEvidence, type ParsedPage } from "@/lib/staged-page-evidence"
import { suggestByMusic } from "@/lib/music-suggestions"
import { suggestPlaces } from "@/lib/staging-suggestions"
import {
  clusterStagedPages,
  groupSuggestions,
  type PageSuggestion,
  type StagedCluster,
  type SuggestionReason,
} from "@notegruva/core/pipeline"
import { and, asc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm"
import { pageImageLinks } from "@/lib/page-image-links"
import type { PageImageLinks } from "@/lib/file-image"

export interface StagingPage {
  id: string
  /** The pile it lies in: `StagingSection.batchId`. */
  batchId?: string
  name: string
  status: "pending" | "processing" | "done" | "failed"
  updatedAt: number | null
  /** Signed links to the page's images (lib/page-image-links.ts). */
  images?: PageImageLinks
  hasOriginal: boolean
  /** Rows that are the same physical page; they move with it. */
  duplicateIds: string[]
  /** Ink runs up to the edge of the scan frame (lib/scan-cut.ts). */
  scanCut?: boolean
  /** "Trenger ny skann" is set on the page (lib/rescan.ts). */
  rescanRequested?: boolean
}

/** Pages shown together in a section: the ones that read as belonging
 *  together, by a shared catalog number, order number or title, then the
 *  rest, loose. */
export interface StagingCluster {
  kind: "catalog" | "order" | "title" | "loose"
  /** The catalog number, order number or title the pages share; null for
   *  the loose pages. */
  label: string | null
  pages: StagingPage[]
}

export interface StagingSection {
  batchId: string
  /** "upload" | "sftp" | "email" | "moved" */
  channel: string
  /** The holder's title: the channel's staging title, the email subject, or
   *  «Flyttet fra …» for pages a person moved out of a set. */
  label: string
  createdAt: Date
  /** For a "moved" section: the set the pages came out of, if it still exists. */
  movedFrom: { id: string; title: string | null } | null
  /** Every page of the section, in the order the clusters show them. */
  pages: StagingPage[]
  clusters: StagingCluster[]
  /** How many pages show that the scan itself was wrong (lib/scan-cut-rules.ts). */
  scanCutPages: number
}

/** Unsorted pages that may belong to a note set that exists. */
export interface StagingSuggestion {
  /** The sets they may belong to: usually one, several when two sets fit
   *  equally well (two arrangements of one title). */
  setIds: string[]
  pages: StagingPage[]
  /** Why, each reason once: catalog numbers, then order numbers, then titles. */
  reasons: SuggestionReason[]
}

export interface StagingArea {
  suggestions: StagingSuggestion[]
  sections: StagingSection[]
  /** Pages a person ignored here ("Ignorer"): kept, shown apart at the
   *  bottom, never suggested, clustered or counted. */
  ignored: StagingPage[]
  ocrTextByPageId: Record<string, string>
}

/** What a cluster's pages share, as printed. */
function clusterLabel(cluster: StagedCluster): string | null {
  if (cluster.kind === "catalog") return cluster.catalog
  if (cluster.kind === "order") return cluster.order
  if (cluster.kind === "title") return cluster.title
  return null
}

function grouped(orgId: string) {
  return and(eq(ingestBatches.orgId, orgId), eq(ingestBatches.status, "grouped"), gt(ingestBatches.unsortedPages, 0))
}

/** How many pages wait in the staging area: the count in the top bar.
 *  Ignored pages do not wait. `unsorted_pages` still counts them: it says
 *  whether a holder holds pages at all (lib/staging-sets.ts). */
export async function countUnsortedPages(orgId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`coalesce(sum(${ingestBatches.unsortedPages}), 0)::int` })
    .from(ingestBatches)
    .where(grouped(orgId))
  const [ignored] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(files)
    .innerJoin(ingestBatches, eq(ingestBatches.stagingNoteSetId, files.noteSetId))
    .where(and(grouped(orgId), isNotNull(files.ignoredAt)))
  return Math.max(0, (row?.n ?? 0) - (ignored?.n ?? 0))
}

interface Holder {
  batchId: string
  channel: string
  createdAt: Date
  stagingId: string
  movedFromId: string | null
  label: string | null
  pages: StagingPage[]
  scanCutPages: number
}

interface Staged {
  ignored: StagingPage[]
  holders: Holder[]
  pageById: Map<string, StagingPage>
  evidence: Map<string, ParsedPage>
  suggestions: PageSuggestion[]
}

/** Every holder of the org with its pages (a duplicate on its primary's
 *  tile), what the parser reads on them, and where they may belong. */
async function loadStaged(orgId: string): Promise<Staged | null> {
  const batches = await db
    .select({
      id: ingestBatches.id,
      channel: ingestBatches.channel,
      createdAt: ingestBatches.createdAt,
      stagingId: ingestBatches.stagingNoteSetId,
      movedFromId: ingestBatches.movedFromNoteSetId,
      label: noteSets.title,
    })
    .from(ingestBatches)
    .innerJoin(noteSets, eq(noteSets.id, ingestBatches.stagingNoteSetId))
    .where(grouped(orgId))
    .orderBy(asc(ingestBatches.createdAt))
  if (batches.length === 0) return null

  const rows = await db
    .select({
      id: files.id,
      noteSetId: files.noteSetId,
      name: files.originalName,
      status: files.status,
      updatedAt: files.updatedAt,
      previewBlobUrl: files.previewBlobUrl,
      displayBlobUrl: files.displayBlobUrl,
      cleanedBlobUrl: files.cleanedBlobUrl,
      rawBlobUrl: files.rawBlobUrl,
      originalExpiresAt: files.originalExpiresAt,
      duplicateOfId: files.duplicateOfId,
      scanCut: files.scanCut,
      sourceId: files.sourceId,
      sourcePageNumber: files.sourcePageNumber,
      ignoredAt: files.ignoredAt,
      rescanRequestedAt: files.rescanRequestedAt,
    })
    .from(files)
    .where(
      inArray(
        files.noteSetId,
        batches.map((b) => b.stagingId),
      ),
    )
    .orderBy(asc(files.sortOrder))

  // Signed links: the browser loads the thumbnails straight from the bucket.
  const imageLinks = new Map(
    await Promise.all(
      rows.map(async (r) => [r.id, await pageImageLinks(r, r.updatedAt?.getTime())] as const),
    ),
  )
  const toPage = (r: (typeof rows)[number], own: typeof rows, batchId: string): StagingPage => ({
    id: r.id,
    batchId,
    name: r.name,
    status: r.status,
    updatedAt: r.updatedAt?.getTime() ?? null,
    images: imageLinks.get(r.id),
    hasOriginal: hasLiveOriginal(r.originalExpiresAt),
    duplicateIds: own.filter((d) => d.duplicateOfId === r.id).map((d) => d.id),
    scanCut: isScanCut(r.scanCut),
    rescanRequested: r.rescanRequestedAt != null,
  })
  const ignored: StagingPage[] = []
  const holders: Holder[] = batches.map((b) => {
    const own = rows.filter((r) => r.noteSetId === b.stagingId)
    // A duplicate shows on its primary's tile, as in a set's gallery.
    const all = own.filter((r) => r.duplicateOfId == null || !own.some((p) => p.id === r.duplicateOfId))
    ignored.push(...all.filter((r) => r.ignoredAt != null).map((r) => toPage(r, own, b.id)))
    const primaries = all.filter((r) => r.ignoredAt == null)
    return {
      batchId: b.id,
      channel: b.channel,
      createdAt: b.createdAt,
      stagingId: b.stagingId,
      movedFromId: b.movedFromId,
      label: b.label,
      pages: primaries.map((r) => toPage(r, own, b.id)),
      scanCutPages: confirmedScanCutPages(primaries),
    }
  })
  const pages = holders.flatMap((h) => h.pages)
  const evidence = await readPageEvidence(pages.map((p) => p.id))
  const bySuggestionText = await suggestPlaces(
    orgId,
    holders.flatMap((h) =>
      h.pages.flatMap((page) => {
        const read = evidence.get(page.id)
        return read
          ? [
              {
                id: page.id,
                title: read.title,
                arrangers: read.arrangers,
                composers: read.composers,
                voiceIds: read.voiceIds,
                fingerprints: read.fingerprints,
                runningTitles: read.runningTitles,
                headerLines: read.headerLines,
                movedFrom: h.movedFromId,
              },
            ]
          : []
      }),
    ),
  )
  // A page with no suggestion from its text may have one from its music.
  const withText = new Set(bySuggestionText.map((s) => s.pageId))
  const byMusic = await suggestByMusic(
    orgId,
    holders.flatMap((h) => h.pages.filter((page) => !withText.has(page.id)).map((page) => ({ id: page.id, movedFrom: h.movedFromId }))),
  )
  const suggestions = [...bySuggestionText, ...byMusic]
  return { ignored, holders, pageById: new Map(pages.map((p) => [p.id, p])), evidence, suggestions }
}

export async function loadStagingArea(orgId: string): Promise<StagingArea> {
  const staged = await loadStaged(orgId)
  if (!staged) return { suggestions: [], sections: [], ignored: [], ocrTextByPageId: {} }
  const { holders, pageById, evidence } = staged
  const pagesOf = (ids: string[]) => ids.flatMap((id) => pageById.get(id) ?? [])
  const pageIds = [...pageById.values(), ...staged.ignored].flatMap((p) => [p.id, ...p.duplicateIds])
  const ocrRuns = pageIds.length === 0 ? [] : await db
    .select({ fileId: stageRuns.fileId, text: sql<string | null>`${stageRuns.result}->>'ocrText'` })
    .from(stageRuns)
    .where(and(inArray(stageRuns.fileId, pageIds), eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done")))
  const ocrTextByPageId = Object.fromEntries(ocrRuns.flatMap((r) => r.fileId && r.text ? [[r.fileId, r.text]] : []))

  const suggestions = groupSuggestions(staged.suggestions).map((group) => ({
    setIds: group.setIds,
    pages: pagesOf(group.pageIds),
    reasons: group.reasons,
  }))
  const suggested = new Set(staged.suggestions.map((s) => s.pageId))

  const movedFromIds = holders.flatMap((h) => (h.movedFromId ? [h.movedFromId] : []))
  const sources =
    movedFromIds.length > 0
      ? await db
          .select({ id: noteSets.id, title: noteSets.title })
          .from(noteSets)
          .where(and(eq(noteSets.orgId, orgId), inArray(noteSets.id, movedFromIds)))
      : []
  const sourceById = new Map(sources.map((s) => [s.id, s]))

  const sections = holders.flatMap((h): StagingSection[] => {
    // A suggested page is shown with its suggestion, not here too.
    const rest = h.pages.filter((page) => !suggested.has(page.id))
    if (rest.length === 0) return []
    const clusters = clusterStagedPages(
      rest.map((page) => {
        const read = evidence.get(page.id)
        return {
          id: page.id,
          fingerprints: read?.fingerprints ?? [],
          title: read?.title ?? "",
          arrangers: read?.arrangers ?? [],
        }
      }),
    ).map(
      (cluster): StagingCluster => ({
        kind: cluster.kind,
        label: clusterLabel(cluster),
        pages: pagesOf(cluster.pageIds),
      }),
    )
    return [
      {
        batchId: h.batchId,
        channel: h.channel,
        label: h.label ?? "Usorterte sider",
        createdAt: h.createdAt,
        movedFrom: h.movedFromId ? (sourceById.get(h.movedFromId) ?? null) : null,
        // The order the page shows them in, so a range selection follows the eye.
        pages: clusters.flatMap((cluster) => cluster.pages),
        clusters,
        scanCutPages: h.scanCutPages,
      },
    ]
  })
  return { suggestions, sections, ignored: staged.ignored, ocrTextByPageId }
}

/**
 * The unsorted pages that may belong to this note set, for the banner on the
 * set's page, or null when there are none.
 */
export async function loadSuggestionForSet(orgId: string, noteSetId: string): Promise<StagingSuggestion | null> {
  const staged = await loadStaged(orgId)
  const mine = staged?.suggestions.filter((s) => s.setIds.length === 1 && s.setIds[0] === noteSetId) ?? []
  if (!staged || mine.length === 0) return null
  const [group] = groupSuggestions(mine.map((s) => ({ ...s, setIds: [noteSetId] })))
  return {
    setIds: [noteSetId],
    pages: group.pageIds.flatMap((id) => staged.pageById.get(id) ?? []),
    reasons: group.reasons,
  }
}
