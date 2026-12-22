/**
 * Gathering a song's pages by a line of text a person taps in the lightbox
 * (docs/spec, *Batch ingestion* → *Gathering pages by a line of text*). Which
 * pages fit is decided by the pure rules in core (`text-gather.ts`); this loads
 * every page's lines, names where the fitting pages are, moves them and puts
 * them back. Callers check the org's `gather` flag and the set's access.
 */
import { createHash } from "node:crypto"
import { and, asc, desc, eq, inArray, isNotNull, isNull, or, gt, ne, sql } from "drizzle-orm"
import {
  countGatherSongs,
  GATHER_TOP_BAND,
  gatherFits,
  gatherTextOf,
  gatherVerdict,
  indexGatherPage,
  needsGatherConfirmation,
  readGatherPick,
  type GatherIndex,
  type OcrLine,
} from "@notegruva/core/pipeline"
import {
  DASHED_CATALOG_SHAPE,
  FOOTER_BAND,
  LETTER_CATALOG_SHAPE,
  type MarginLine,
} from "@notegruva/parser"
import { db } from "@/db/index"
import {
  files,
  ingestBatches,
  manualActions,
  noteSets,
  pageGathers,
  stageRuns,
  stagingSuggestionDismissals,
  type GatheredPage,
} from "@/db/schema"
import { gatherLineBoxes } from "@/lib/text-gather-boxes"
import type {
  GatherAnswer,
  GatherBlock,
  GatherLine,
  GatherRequest,
  GatherResult,
  GatherSet,
  UndoableGather,
} from "@/lib/text-gather-types"
import { createId } from "@/lib/ids"
import { contentChangedAt, isCurrent } from "@/lib/note-set-status"
import { reviewedSetIds } from "@/lib/note-set-review-sql"
import { readPageEvidence } from "@/lib/staged-page-evidence"
import { isSyncLocked } from "@/lib/sync-lock"
import { pagesCanMove } from "@/lib/page-move-plan"

interface IndexedPage {
  id: string
  noteSetId: string
  /** Changes with the image, see `fileImageUrl`. */
  version: number | null
  text: GatherIndex
}

interface SetFacts {
  title: string | null
  blocked: GatherBlock | null
  /** Pages in use. */
  pages: number
}

/** Every page in use in the org, ready to be matched, each set's in its order. */
interface OrgPages {
  pages: IndexedPage[]
  sets: Map<string, SetFacts>
  /** Holders of unsorted pages, with the set a person moved the pages out of. */
  holders: Map<string, { movedFrom: string | null }>
}

/** Lines in the header and the footer, where a title counts. */
const ZONE_LINES = "$[*] ? (@.centerY <= $top || @.centerY >= $bottom).text"
/** Lines anywhere that may hold a catalog number. */
const NUMBERED_LINES = `$[*] ? (@.text like_regex ${JSON.stringify(DASHED_CATALOG_SHAPE)} || @.text like_regex ${JSON.stringify(LETTER_CATALOG_SHAPE)}).text`

async function loadOrgPages(orgId: string): Promise<OrgPages> {
  const height = sql`(${stageRuns.result}->>'pageHeight')::float`
  const [rows, sets, batches] = await Promise.all([
    db
      .select({
        id: files.id,
        noteSetId: files.noteSetId,
        createdAt: files.createdAt,
        updatedAt: files.updatedAt,
        status: files.status,
        margin: sql<MarginLine[] | null>`${stageRuns.result}->'marginLines'`,
        zone: sql<string[] | null>`jsonb_path_query_array(${stageRuns.result}->'rawLines', ${ZONE_LINES}::jsonpath,
          jsonb_build_object('top', ${height} * ${GATHER_TOP_BAND}::float, 'bottom', ${height} * ${FOOTER_BAND}::float))`,
        numbered: sql<string[] | null>`jsonb_path_query_array(${stageRuns.result}->'rawLines', ${NUMBERED_LINES}::jsonpath)`,
      })
      .from(files)
      .innerJoin(noteSets, eq(noteSets.id, files.noteSetId))
      // A page not read yet still counts as one of its set's pages.
      .leftJoin(
        stageRuns,
        and(eq(stageRuns.fileId, files.id), eq(stageRuns.stage, "extract"), eq(stageRuns.status, "done")),
      )
      .where(and(eq(noteSets.orgId, orgId), isNull(files.ignoredAt), isNull(files.duplicateOfId)))
      .orderBy(asc(files.sortOrder), asc(files.createdAt)),
    db
      .select({
        id: noteSets.id,
        title: noteSets.title,
        ingestTitle: noteSets.ingestTitle,
        pipelineStatus: noteSets.pipelineStatus,
        analyzedAt: noteSets.analyzedAt,
        pagesAddedAt: noteSets.pagesAddedAt,
        externalIngestStatus: noteSets.externalIngestStatus,
        externalIngestedAt: noteSets.externalIngestedAt,
      })
      .from(noteSets)
      .where(eq(noteSets.orgId, orgId)),
    db
      .select({
        holderId: ingestBatches.stagingNoteSetId,
        status: ingestBatches.status,
        movedFrom: ingestBatches.movedFromNoteSetId,
      })
      .from(ingestBatches)
      .where(
        and(eq(ingestBatches.orgId, orgId), or(ne(ingestBatches.status, "grouped"), gt(ingestBatches.unsortedPages, 0))),
      ),
  ])

  // Sets where a person has given every page a verdict give no pages away.
  const reviewed = await reviewedSetIds(sets.map((s) => s.id))
  // A batch still arriving or being sorted: its pages are nobody's yet.
  const arriving = new Set(batches.filter((b) => b.status !== "grouped").map((b) => b.holderId))
  const holders = new Map(
    batches.filter((b) => b.status === "grouped").map((b) => [b.holderId, { movedFrom: b.movedFrom }]),
  )
  const usable = rows.filter((r) => !arriving.has(r.noteSetId))
  const pagesOf = new Map<string, { count: number; latest: Date }>()
  for (const row of usable) {
    const seen = pagesOf.get(row.noteSetId)
    pagesOf.set(row.noteSetId, {
      count: (seen?.count ?? 0) + 1,
      latest: seen && seen.latest > row.createdAt ? seen.latest : row.createdAt,
    })
  }
  return {
    holders,
    pages: usable
      .filter((r) => r.status === "done")
      .map((r) => ({
        id: r.id,
        noteSetId: r.noteSetId,
        version: r.updatedAt?.getTime() ?? null,
        text: indexGatherPage({ zone: r.zone ?? [], numbered: r.numbered ?? [], margin: r.margin ?? [] }),
      })),
    sets: new Map(
      sets
        .filter((s) => !arriving.has(s.id) && !holders.has(s.id))
        .map((s) => {
          const own = pagesOf.get(s.id)
          const changedAt = contentChangedAt(s.pagesAddedAt, own?.latest ?? null)
          const blocked: GatherBlock | null = isSyncLocked(s.externalIngestStatus)
            ? "uploading"
            : !pagesCanMove(s)
              ? "processing"
              : s.externalIngestStatus === "done" && isCurrent(s.externalIngestedAt, changedAt)
                ? "published"
                : reviewed.has(s.id)
                  ? "reviewed"
                  : null
          return [s.id, { title: s.title ?? s.ingestTitle, blocked, pages: own?.count ?? 0 }]
        }),
    ),
  }
}

/** Set id → the pages a person said do not belong there: "Ikke her", or moved out. */
async function loadRefusals(orgId: string, holders: OrgPages["holders"], pages: IndexedPage[]) {
  const [dismissed, moved, undone] = await Promise.all([
    db
      .select({ fileId: stagingSuggestionDismissals.fileId, noteSetId: stagingSuggestionDismissals.noteSetId })
      .from(stagingSuggestionDismissals)
      .where(eq(stagingSuggestionDismissals.orgId, orgId)),
    // The log names the set the pages left. A gather is logged on the set it
    // filled as well, for the unsorted pages, and those rows are no refusal.
    db
      .select({ noteSetId: manualActions.noteSetId, fileIds: manualActions.fileIds })
      .from(manualActions)
      .where(
        and(
          eq(manualActions.orgId, orgId),
          inArray(manualActions.action, ["pages.move", "pages.move-to-staging", "pages.gather"]),
          sql`${manualActions.after}->>'targetId' is distinct from ${manualActions.noteSetId}`,
        ),
      ),
    db
      .select({ noteSetId: pageGathers.noteSetId, pages: pageGathers.pages })
      .from(pageGathers)
      .where(and(eq(pageGathers.orgId, orgId), isNotNull(pageGathers.undoneAt))),
  ])
  const refused = new Map<string, Set<string>>()
  const add = (noteSetId: string, fileId: string) => {
    const set = refused.get(noteSetId) ?? new Set<string>()
    set.add(fileId)
    refused.set(noteSetId, set)
  }
  for (const d of dismissed) add(d.noteSetId, d.fileId)
  for (const m of moved) if (Array.isArray(m.fileIds)) for (const id of m.fileIds) add(m.noteSetId, String(id))
  // "Angre" also puts pages in a holder that names the set they left. It takes
  // back one gather, often to try a better line, so it says nothing of a page.
  const undonePages = new Set(undone.flatMap((g) => g.pages.map((p) => `${g.noteSetId} ${p.fileId}`)))
  for (const page of pages) {
    const from = holders.get(page.noteSetId)?.movedFrom
    if (from && !undonePages.has(`${from} ${page.id}`)) add(from, page.id)
  }
  return refused
}

interface Context extends OrgPages {
  refused: Map<string, Set<string>>
}

async function loadContext(orgId: string): Promise<Context> {
  const org = await loadOrgPages(orgId)
  return { ...org, refused: await loadRefusals(orgId, org.holders, org.pages) }
}

const keyOf = (ids: string[]) => createHash("sha256").update([...ids].sort().join(" ")).digest("hex").slice(0, 16)

/** Where the pages with every one of the texts are. */
interface Found {
  texts: string[]
  own: IndexedPage[]
  unsorted: IndexedPage[]
  /** The other sets, with the pages that fit. */
  sets: Map<string, IndexedPage[]>
}

/** `into` is the set on screen, or null in the staging area. */
function find(ctx: Context, into: string | null, fileId: string, texts: string[]): Found {
  const picks = texts.flatMap((t) => readGatherPick(t) ?? [])
  const refused = into ? ctx.refused.get(into) : undefined
  const found: Found = { texts, own: [], unsorted: [], sets: new Map() }
  for (const page of ctx.pages) {
    const unsorted = ctx.holders.has(page.noteSetId)
    // In the staging area the page on screen goes along whatever it reads.
    const onScreen = into === null && unsorted && page.id === fileId
    if (!onScreen && !gatherFits(page.text, picks)) continue
    if (page.noteSetId === into) found.own.push(page)
    else if (refused?.has(page.id)) continue
    else if (unsorted) found.unsorted.push(page)
    else found.sets.set(page.noteSetId, [...(found.sets.get(page.noteSetId) ?? []), page])
  }
  return found
}

/** The unsorted pages that may go into an existing set from the staging area. */
const unsortedFor = (ctx: Context, found: Found, setId: string, fileId: string) =>
  found.unsorted.filter((p) => p.id === fileId || !ctx.refused.get(setId)?.has(p.id))

function answerOf(
  ctx: Context,
  into: string | null,
  fileId: string,
  found: Found,
  titles: ReadonlyMap<string, string>,
): GatherAnswer {
  const setTitle = (id: string) => ctx.sets.get(id)?.title ?? null
  const songs = countGatherSongs({
    setTitles: [...found.sets.keys()].map(setTitle),
    unsortedTitles: found.unsorted.flatMap((p) => titles.get(p.id) ?? []),
    own: [...found.texts, ...(into ? [setTitle(into) ?? ""] : [])],
  })
  const sets = [...found.sets].flatMap(([id, pages]): GatherSet[] => {
    const facts = ctx.sets.get(id)
    if (!facts) return []
    const title = facts.title ?? "Uten tittel"
    if (into === null) {
      const going = unsortedFor(ctx, found, id, fileId)
      // Approved or published takes pages, and is then looked at again.
      const blocked = facts.blocked === "uploading" || facts.blocked === "processing" ? facts.blocked : null
      return [{ id, title, count: going.length, key: keyOf(going.map((p) => p.id)), blocked, pages: [] }]
    }
    const blocked = facts.blocked ?? (pages.length >= facts.pages ? "whole-set" : null)
    const shown = blocked ? [] : pages.map((p) => ({ id: p.id, version: p.version }))
    return [{ id, title, count: pages.length, key: keyOf(pages.map((p) => p.id)), blocked, pages: shown }]
  })
  const verdict = gatherVerdict(
    found.texts.flatMap((t) => readGatherPick(t) ?? []),
    songs,
  )
  return {
    verdict,
    songs,
    otherSets: sets.length,
    own: found.own.length,
    unsorted: { count: found.unsorted.length, key: keyOf(found.unsorted.map((p) => p.id)) },
    sets: verdict !== "ok" ? [] : sets.sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, "nb")),
  }
}

/** The title read on each unsorted page that fits one of the searches. */
async function unsortedTitles(found: Found[]): Promise<Map<string, string>> {
  const ids = [...new Set(found.flatMap((f) => f.unsorted.map((p) => p.id)))]
  return new Map([...(await readPageEvidence(ids))].map(([id, page]) => [id, page.title]))
}

/** How many pages have every one of the texts, and where they are. */
export async function countGather(
  orgId: string,
  into: string | null,
  fileId: string,
  texts: string[],
): Promise<GatherAnswer> {
  const ctx = await loadContext(orgId)
  const found = find(ctx, into, fileId, texts)
  return answerOf(ctx, into, fileId, found, await unsortedTitles([found]))
}

interface StoredLines {
  rawLines?: OcrLine[]
  marginLines?: MarginLine[]
  imageWidth?: number
  imageHeight?: number
}

/**
 * The lines of a page that can be tapped, each with its place and its answer,
 * so a tap needs no wait. `imageSize` reads the size of the page's image, for a
 * page read before it was stored.
 */
export async function loadGatherLines(
  orgId: string,
  into: string | null,
  fileId: string,
  imageSize: () => Promise<{ width: number; height: number } | null>,
): Promise<GatherLine[]> {
  const [run] = await db
    .select({ result: stageRuns.result })
    .from(stageRuns)
    .innerJoin(files, eq(files.id, stageRuns.fileId))
    .where(
      and(
        eq(stageRuns.fileId, fileId),
        eq(stageRuns.stage, "extract"),
        eq(stageRuns.status, "done"),
        // Turned or cut since it was read: the lines stand somewhere else now.
        isNull(files.imageEditedAt),
      ),
    )
  const stored = (run?.result ?? {}) as StoredLines
  const size =
    stored.imageWidth && stored.imageHeight
      ? { width: stored.imageWidth, height: stored.imageHeight }
      : await imageSize()
  if (!size) return []
  const lines = gatherLineBoxes(stored.rawLines ?? [], stored.marginLines ?? [], size).flatMap((line) => {
    const text = gatherTextOf(line.text)
    return readGatherPick(text) ? [{ ...line, text }] : []
  })
  if (lines.length === 0) return []
  const ctx = await loadContext(orgId)
  const found = lines.map((line) => find(ctx, into, fileId, [line.text]))
  const titles = await unsortedTitles(found)
  return lines.map((line, i) => ({ ...line, answer: answerOf(ctx, into, fileId, found[i], titles) }))
}

/** What a gather did, for the log: one entry per place pages came from. */
export interface GatherOutcome {
  result: GatherResult
  moves: Array<{ fromNoteSetId: string | null; fileIds: string[] }>
}

const nothing = (result: GatherResult): GatherOutcome => ({ result, moves: [] })

/**
 * "Hent sidene": works the match out again and moves the pages when they are
 * the ones that were counted. `beforeMove` gets what is about to move, for the
 * log. Throws with a message the UI shows.
 */
export async function gatherPages(
  orgId: string,
  /** The set on screen, or null in the staging area. */
  onSet: string | null,
  request: GatherRequest,
  beforeMove: (moves: GatherOutcome["moves"]) => Promise<void> = async () => {},
): Promise<GatherOutcome> {
  const ctx = await loadContext(orgId)
  const found = find(ctx, onSet, request.fileId, request.texts)
  const answer = answerOf(ctx, onSet, request.fileId, found, await unsortedTitles([found]))
  const changed = nothing({ changed: answer })
  if (answer.verdict !== "ok") return changed

  let unsorted: IndexedPage[] = []
  const taken: Array<{ sourceId: string; fileIds: string[] }> = []
  if (onSet === null) {
    const target = request.into === null ? null : answer.sets.find((s) => s.id === request.into)
    if (target === undefined || target?.blocked) return changed
    if ((target ?? answer.unsorted).key !== request.unsortedKey) return changed
    unsorted = target ? unsortedFor(ctx, found, target.id, request.fileId) : found.unsorted
  } else {
    if (request.unsortedKey !== null) {
      if (answer.unsorted.key !== request.unsortedKey) return changed
      unsorted = found.unsorted
    }
    for (const want of new Map(request.sets.map((s) => [s.id, s])).values()) {
      const set = answer.sets.find((s) => s.id === want.id)
      if (!set || set.blocked || set.key !== want.key) return changed
      taken.push({ sourceId: set.id, fileIds: (found.sets.get(set.id) ?? []).map((p) => p.id) })
    }
  }
  const total = unsorted.length + taken.reduce((n, t) => n + t.fileIds.length, 0)
  if (total === 0) return changed
  if (!request.confirmed && needsGatherConfirmation({ pages: total, sets: taken.length })) {
    return nothing({ needsConfirmation: true })
  }

  const unsortedIds = unsorted.map((p) => p.id)
  const moves = [
    ...(unsortedIds.length > 0 ? [{ fromNoteSetId: null, fileIds: unsortedIds }] : []),
    ...taken.map((t) => ({ fromNoteSetId: t.sourceId, fileIds: t.fileIds })),
  ]
  await beforeMove(moves)

  let noteSetId = onSet ?? request.into
  const gathered: GatheredPage[] = []
  const { placeStagingPages } = await import("@/lib/ingest-grouping")
  const placeUnsorted = async () => {
    if (unsortedIds.length === 0) return
    // A duplicate follows its page, and must be put back with it.
    const copies = await db.select({ id: files.id }).from(files).where(inArray(files.duplicateOfId, unsortedIds))
    const placed = await placeStagingPages(
      orgId,
      unsortedIds,
      noteSetId ? { kind: "existing", noteSetId } : { kind: "new" },
    )
    noteSetId = placed.noteSetId
    gathered.push(
      ...[...new Set([...unsortedIds, ...copies.map((c) => c.id)])].map((fileId) => ({ fileId, fromNoteSetId: null })),
    )
  }
  if (taken.length > 0 && noteSetId) {
    const { movePagesFromSets } = await import("@/lib/note-set-split")
    const moved = await movePagesFromSets(orgId, taken, noteSetId, placeUnsorted)
    gathered.push(
      ...moved.flatMap((m) => m.movedIds.map((fileId) => ({ fileId, fromNoteSetId: m.sourceId }))),
    )
  } else {
    await placeUnsorted()
  }
  if (!noteSetId) throw new Error("Fant ikke notesettet")
  await db.insert(pageGathers).values({ id: createId(), orgId, noteSetId, texts: request.texts, pages: gathered })
  return {
    result: { ok: true, noteSetId, moved: total, isNew: onSet === null && request.into === null },
    moves,
  }
}

/** The set's last gather, when every page of it is still there to put back. */
async function lastGather(orgId: string, noteSetId: string) {
  const [gather] = await db
    .select()
    .from(pageGathers)
    .where(and(eq(pageGathers.orgId, orgId), eq(pageGathers.noteSetId, noteSetId), isNull(pageGathers.undoneAt)))
    .orderBy(desc(pageGathers.createdAt))
    .limit(1)
  if (!gather || gather.pages.length === 0) return null
  const here = await db
    .select({ id: files.id, duplicateOfId: files.duplicateOfId })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        inArray(
          files.id,
          gather.pages.map((p) => p.fileId),
        ),
      ),
    )
  return here.length === gather.pages.length ? gather : null
}

async function setIsSignedOff(orgId: string, noteSetId: string): Promise<boolean> {
  const set = await db.query.noteSets.findFirst({
    where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    columns: {
      pagesAddedAt: true,
      externalIngestStatus: true,
      externalIngestedAt: true,
    },
  })
  if (!set) return true
  return (
    isSyncLocked(set.externalIngestStatus) ||
    isCurrent(set.externalIngestedAt, set.pagesAddedAt) ||
    (await reviewedSetIds([noteSetId])).has(noteSetId)
  )
}

/** The gather "Angre" is offered for on the set's page, or null. */
export async function loadUndoableGather(orgId: string, noteSetId: string): Promise<UndoableGather | null> {
  const gather = await lastGather(orgId, noteSetId)
  if (!gather || (await setIsSignedOff(orgId, noteSetId))) return null
  const perSet = new Map<string, number>()
  for (const { fromNoteSetId } of gather.pages) {
    if (fromNoteSetId) perSet.set(fromNoteSetId, (perSet.get(fromNoteSetId) ?? 0) + 1)
  }
  const titles =
    perSet.size > 0
      ? await db
          .select({ id: noteSets.id, title: noteSets.title, ingestTitle: noteSets.ingestTitle })
          .from(noteSets)
          .where(and(eq(noteSets.orgId, orgId), inArray(noteSets.id, [...perSet.keys()])))
      : []
  const titleOf = new Map(titles.map((t) => [t.id, t.title ?? t.ingestTitle]))
  const set = await db.query.noteSets.findFirst({
    where: eq(noteSets.id, noteSetId),
    columns: { pipelineStatus: true, analyzedAt: true },
  })
  return {
    id: gather.id,
    ready: set !== undefined && pagesCanMove(set),
    moved: gather.pages.length,
    unsorted: gather.pages.filter((p) => p.fromNoteSetId === null).length,
    from: [...perSet].map(([id, count]) => ({ title: titleOf.get(id) ?? "Uten tittel", count })),
  }
}

/**
 * "Angre": each page goes back to the set it came from, and the unsorted ones
 * to the staging area. A page whose set is gone since goes to the staging area
 * too. Throws with a message the UI shows.
 */
export async function undoGather(
  orgId: string,
  noteSetId: string,
  gatherId: string,
): Promise<{ sourceDeleted: boolean; pages: GatheredPage[] }> {
  const gather = await lastGather(orgId, noteSetId)
  if (!gather || gather.id !== gatherId || (await setIsSignedOff(orgId, noteSetId))) {
    throw new Error("Dette kan ikke angres lenger")
  }
  const from = [...new Set(gather.pages.flatMap((p) => p.fromNoteSetId ?? []))]
  const left =
    from.length > 0
      ? await db
          .select({ id: noteSets.id, status: noteSets.externalIngestStatus })
          .from(noteSets)
          .where(and(eq(noteSets.orgId, orgId), inArray(noteSets.id, from)))
      : []
  if (left.some((s) => isSyncLocked(s.status))) {
    throw new Error("Vent til notesettet sidene kom fra, er ferdig lastet opp")
  }
  const exists = new Set(left.map((s) => s.id))
  const groups = new Map<string | null, string[]>()
  for (const page of gather.pages) {
    const to = page.fromNoteSetId && exists.has(page.fromNoteSetId) ? page.fromNoteSetId : null
    groups.set(to, [...(groups.get(to) ?? []), page.fileId])
  }

  // Claimed first, so two presses cannot both move the pages.
  const claimed = await db
    .update(pageGathers)
    .set({ undoneAt: new Date() })
    .where(and(eq(pageGathers.id, gather.id), isNull(pageGathers.undoneAt)))
    .returning({ id: pageGathers.id })
  if (claimed.length === 0) throw new Error("Dette kan ikke angres lenger")
  try {
    const { returnPages } = await import("@/lib/note-set-split")
    const { sourceDeleted } = await returnPages(
      orgId,
      noteSetId,
      [...groups].map(([toId, fileIds]) => ({ toId, fileIds })),
    )
    return { sourceDeleted, pages: gather.pages }
  } catch (err) {
    await db.update(pageGathers).set({ undoneAt: null }).where(eq(pageGathers.id, gather.id))
    throw err
  }
}
