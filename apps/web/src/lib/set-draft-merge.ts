/**
 * What a set's pages become when its analysis is done: the draft's values,
 * and what a person did while it ran (docs/spec/processing-pipeline.md,
 * *Re-run entry points*). The person wins, page by page and value by value.
 * Pure, so the rules are tested without a database.
 */
import { offVoiceAtMs, categoryRulesOutVoice, isOffVoice } from "@/lib/voice-unassigned"
import { duplicateRoot } from "@/lib/page-verdict"
import { clearVoice, type DraftPage, type SetDraft } from "@/lib/set-draft"

/** Whether any of the values is another one than when the run began. */
function changed(read: Readonly<DraftPage>, now: DraftPage, ...keys: (keyof DraftPage)[]): boolean {
  return keys.some((key) => JSON.stringify(read[key]) !== JSON.stringify(now[key]))
}

/**
 * A person set the page's category during the run, or took back one they had
 * set. "Bruk denne" also copies a category the analysis had set from version
 * to version: that is no word on the category, and the draft has a newer one.
 */
function categoryByPerson(read: Readonly<DraftPage>, now: DraftPage): boolean {
  return (
    changed(read, now, "pageCategory", "pageCategorySource", "voiceUnassignedAt") &&
    (now.pageCategorySource === "manual" || read.pageCategorySource === "manual")
  )
}

/** The same for the page's voice. */
function voiceByPerson(read: Readonly<DraftPage>, now: DraftPage): boolean {
  return (
    changed(read, now, "assignedInstrument", "assignedInstrumentSource") &&
    (now.assignedInstrumentSource === "manual" || read.assignedInstrumentSource === "manual")
  )
}

function placedOnVoice(read: Readonly<DraftPage>, now: DraftPage): boolean {
  return voiceByPerson(read, now) && now.assignedInstrumentSource === "manual"
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The stored `clean_analysis` with what the analysis read off the page
 *  (lib/page-order.ts, lib/flex-parts.ts). The mark of an order a person
 *  dragged the pages into is theirs to set and to lose. */
function withPageFacts(stored: unknown, drafted: unknown): unknown {
  if (!isObject(stored) || !isObject(drafted)) return stored
  const { pageOrder, flexPartCount: _old, ...rest } = stored
  const byHand = isObject(pageOrder) && pageOrder.manual === true
  const { manual: _mark, ...order } = isObject(drafted.pageOrder) ? drafted.pageOrder : {}
  return {
    ...rest,
    ...(drafted.pageOrder !== undefined || byHand ? { pageOrder: { ...order, ...(byHand ? { manual: true } : {}) } } : {}),
    ...(drafted.flexPartCount !== undefined ? { flexPartCount: drafted.flexPartCount } : {}),
  }
}

function takeCategory(to: DraftPage, from: Readonly<DraftPage>): void {
  to.pageCategory = from.pageCategory
  to.pageCategorySource = from.pageCategorySource
  to.voiceUnassignedAt = from.voiceUnassignedAt
}

function takeVoice(to: DraftPage, from: Readonly<DraftPage>): void {
  to.assignedInstrument = from.assignedInstrument
  to.assignedInstrumentSource = from.assignedInstrumentSource
}

/** One page, before the versions are looked at together. */
function mergePage(read: Readonly<DraftPage>, drafted: DraftPage, now: DraftPage): DraftPage {
  const page: DraftPage = {
    ...now,
    duplicateOfId: drafted.duplicateOfId,
    handedOverToId: changed(read, now, "handedOverToId") ? now.handedOverToId : drafted.handedOverToId,
    sortOrder: changed(read, now, "sortOrder") ? now.sortOrder : drafted.sortOrder,
    cleanAnalysis: withPageFacts(now.cleanAnalysis, drafted.cleanAnalysis),
  }
  if (!changed(read, now, "ignoredAt", "ignoredSource")) {
    page.ignoredAt = drafted.ignoredAt
    page.ignoredSource = drafted.ignoredSource
  }
  // A page put on a voice is an instrument page, whatever the run made of it.
  if (!categoryByPerson(read, now) && !placedOnVoice(read, now)) takeCategory(page, drafted)
  if (!voiceByPerson(read, now)) takeVoice(page, drafted)
  return page
}

/**
 * When a person last said something about this version during the run that
 * makes it the one to use: approved it, picked it with "Bruk denne", asked for
 * a new scan of it or took it off its voice. Null when they did not.
 */
function chosenAtMs(read: Readonly<DraftPage>, now: DraftPage): number | null {
  const at = [
    changed(read, now, "pageApprovedAt") ? now.pageApprovedAt?.getTime() : null,
    changed(read, now, "versionPickedAt") ? now.versionPickedAt?.getTime() : null,
    changed(read, now, "rescanRequestedAt") ? now.rescanRequestedAt?.getTime() : null,
    categoryByPerson(read, now) ? offVoiceAtMs(now) : null,
  ].flatMap((ms) => ms ?? [])
  return at.length > 0 ? Math.max(...at) : null
}

/** Whether the run read exactly the pages that are in the set now. A page that
 *  is still being read does not count: its own ready-check starts a new run. */
function samePages(draft: SetDraft, now: readonly DraftPage[]): boolean {
  const done = now.filter((page) => page.status === "done")
  const read = [...draft.read.values()].filter((page) => page.status === "done")
  return done.length === read.length && done.every((page) => draft.read.get(page.id)?.status === "done")
}

/**
 * The rows to store, from the draft and the rows as they are `now` (locked by
 * the caller). Null when pages came or went since the draft was read: a result
 * is never fitted to pages the run did not see.
 */
export function mergeDraft(draft: SetDraft, now: readonly DraftPage[]): DraftPage[] | null {
  if (!samePages(draft, now)) return null
  const stored = new Map(now.map((page) => [page.id, page]))
  const merged = new Map<string, DraftPage>()
  for (const page of now) {
    const read = draft.read.get(page.id)
    const drafted = draft.pages.get(page.id)
    merged.set(page.id, read && drafted ? mergePage(read, drafted, page) : { ...page })
  }

  // A version taken out of its page during the run ("Ikke samme side", or
  // moved to a voice of its own) stays a page of its own.
  const inUseNow = (id: string) => duplicateRoot(id, (at) => stored.get(at)?.duplicateOfId)
  const alone = new Set(
    now.flatMap((page) => {
      const was = draft.read.get(page.id)?.duplicateOfId
      return was && page.duplicateOfId === null && inUseNow(was) !== page.id ? [page.id] : []
    }),
  )
  for (const id of alone) {
    const [page, own] = [merged.get(id), stored.get(id)]
    if (!page || !own) continue
    // As an older version the draft gave it nothing.
    if (page.duplicateOfId !== null) {
      takeCategory(page, own)
      takeVoice(page, own)
    }
    page.duplicateOfId = null
  }

  const versions = new Map<string, string[]>()
  for (const id of draft.pages.keys()) {
    if (alone.has(id) || !merged.has(id)) continue
    const root = duplicateRoot(id, (at) => draft.pages.get(at)?.duplicateOfId)
    versions.set(root, [...(versions.get(root) ?? []), id])
  }
  for (const [drafted, ids] of versions) settleVersions(draft, stored, merged, drafted, ids)

  for (const page of merged.values()) {
    if (categoryRulesOutVoice(page) && page.assignedInstrumentSource !== "manual") clearVoice(page)
  }
  return [...merged.values()]
}

/**
 * Which version of one page the set uses. `drafted` is the run's own answer,
 * and `ids` are the versions it linked. A person's word during the run beats
 * it, the last one first, and a version ignored meanwhile stands for nothing.
 */
function settleVersions(
  draft: SetDraft,
  stored: ReadonlyMap<string, DraftPage>,
  merged: ReadonlyMap<string, DraftPage>,
  drafted: string,
  ids: readonly string[],
): void {
  const versions = ids.flatMap((id) => {
    const [read, now, page] = [draft.read.get(id), stored.get(id), merged.get(id)]
    return read && now && page ? [{ read, now, page }] : []
  })
  const live = versions.filter((v) => v.page.ignoredAt === null)
  const chosen = live
    .flatMap((v) => {
      const at = chosenAtMs(v.read, v.now)
      return at === null ? [] : [{ v, at }]
    })
    .sort((a, b) => b.at - a.at)[0]?.v
  const own = (live.length > 0 ? live : versions).find((v) => v.page.id === drafted)
  const inUse =
    chosen ??
    own ??
    live.find((v) => v.page.pageApprovedAt !== null) ??
    live.find((v) => v.page.versionPickedAt !== null) ??
    live.find((v) => v.now.duplicateOfId === null) ??
    live[0] ??
    versions[0]
  if (!inUse) return

  const from = merged.get(drafted)
  if (inUse.page.id !== drafted && from) {
    // It takes the place the run gave the other one, as "Bruk denne" does
    // (promoteVersion in lib/page-review.ts).
    const placed = placedOnVoice(inUse.read, inUse.now)
    if (!categoryByPerson(inUse.read, inUse.now) && !placed) takeCategory(inUse.page, from)
    if (!voiceByPerson(inUse.read, inUse.now)) takeVoice(inUse.page, from)
    if (!changed(inUse.read, inUse.now, "sortOrder")) inUse.page.sortOrder = from.sortOrder
    inUse.page.handedOverToId = null
    if (ids.includes(drafted) && from.ignoredAt === null) {
      if (from.pageCategorySource !== "manual") {
        from.pageCategory = null
        from.pageCategorySource = null
      }
      if (from.assignedInstrumentSource !== "manual") clearVoice(from)
    }
  }

  for (const { read, now, page } of versions) {
    if (page.id === inUse.page.id) {
      page.duplicateOfId = null
      continue
    }
    page.duplicateOfId = inUse.page.id
    page.pageApprovedAt = null
    // What a person set during the run on a version that is now an older one
    // was said about the page, so it goes on the version the set shows.
    if (placedOnVoice(read, now) && inUse.page.assignedInstrumentSource !== "manual") {
      takeCategory(inUse.page, page)
      takeVoice(inUse.page, page)
    } else if (
      categoryByPerson(read, now) &&
      now.pageCategorySource === "manual" &&
      !isOffVoice(now) &&
      inUse.page.pageCategorySource !== "manual"
    ) {
      takeCategory(inUse.page, page)
    }
  }
}
