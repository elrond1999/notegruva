/**
 * Which notefils a note set becomes in the portal, and which of them a sync
 * has to send. Pure: the check before a sync (`checkBeforeSync`) and the
 * sync itself (`portal-sink.ts`) both plan with this, so the summary the
 * director confirms is what the upload does.
 *
 * See `docs/specs/third-party-ingest-styreportalen.md#re-ingest-policy`.
 */
import { createHash } from "node:crypto"
import type { ExternalPart, IngestFile, PartChangeWhy, SentPage, SyncPages } from "../types"
import { mapGruppe } from "./instrument-map"
import type { StyreportalenGruppe } from "./instrument-map"
import {
  buildCoverFilename,
  buildNotefilFilename,
  buildScoreFilename,
  flexVoiceName,
  hasNoStandardName,
  sharedMemberLabels,
  voiceLabeler,
} from "./voice-label"
import { sortPagesInPart } from "@/lib/page-order"
import { customVoiceName, type VoiceNames } from "@/lib/voice-names"

/** The part key the cover went up under before 2026-11-20. The cover is no
 *  longer uploaded (it was tagged `Dirigent / Partitur`, which is for the
 *  score only, and the portal has no place for a cover image); the key is
 *  kept to read old records. */
export const COVER_KEY = "cover"

/** The part key of the score notefil: every score page in one PDF, tagged
 *  `Dirigent / Partitur` (decided 2026-11-17). */
export const SCORE_KEY = "score"

/** The fields of an `IngestFile` planning reads (no image bytes). */
export type PlanFile = Pick<
  IngestFile,
  "fileId" | "pageCategory" | "assignedInstrument" | "sortOrder" | "contentHash"
> &
  Partial<Pick<IngestFile, "approved" | "analysis">>

export interface NotefilPlan<F extends PlanFile = PlanFile> {
  /** `SCORE_KEY`, or the voice key (`voiceLabeler`). */
  key: string
  filename: string
  gruppe: StyreportalenGruppe
  /** The label we look for in the band's Stemmer panel. The same as `key`,
   *  but for a sheet of a flex set: "Part 4 in F", with the instrument only in
   *  the key and the file name. Two parts of a set can share it there. */
  stemme: string
  /** A shared part only: the label of each instrument it names. The file
   *  goes under all of their voices when the band has them (`matchVoices`). */
  members?: string[]
  /** A part the parser names by its printed label: without a voice of its
   *  own name in the band's list it goes under the shared "Annet" voice
   *  (`matchVoices`). */
  other?: boolean
  /** The part's pages in the order they are sent: a voice as the set's page
   *  shows it (`inShownOrder`), the score in scan order. */
  files: F[]
  fingerprint: string
}

export type PartChange = "new" | "changed" | "unchanged"

export interface PlannedPart<F extends PlanFile = PlanFile> {
  plan: NotefilPlan<F>
  change: PartChange
  /** What an earlier sync uploaded for this key, if anything. */
  previous: ExternalPart | null
}

/**
 * Plan the per-voice notefils for a set's pages.
 *
 * `score` pages → one notefil "Partitur", tagged `Dirigent / Partitur` too,
 * in scan order (how the set's page shows the Partitur row).
 * `instrument` pages → one notefil per `assignedInstrument` voice, its pages
 * in the order the set's page shows them (`inShownOrder`), not scan order.
 * `cover` pages, `overview` pages (the instrument list) and instrument pages
 * without `assignedInstrument` → dropped. The cover waits until the portal
 * can hold a cover image: `Dirigent / Partitur` is for score pages only.
 *
 * A voice a member renamed (`voiceNames`) is uploaded under that name; its
 * `key` and `stemme` stay the generated label, so matching the band's voice
 * and earlier syncs is unchanged. Two parts never share a file name (the
 * upload finds its row by name): the later one gets its label added.
 */
export function planNotefils<F extends PlanFile>(
  files: ReadonlyArray<F>,
  voiceNames: VoiceNames = {},
): NotefilPlan<F>[] {
  const result: NotefilPlan<F>[] = []

  const scorePages = files.filter((f) => f.pageCategory === "score").sort(bySortOrder)
  if (scorePages.length > 0) {
    result.push({
      key: SCORE_KEY,
      filename: buildScoreFilename(),
      gruppe: "Dirigent",
      stemme: "Partitur",
      files: scorePages,
      fingerprint: partFingerprint(scorePages),
    })
  }

  // One bucket per voice. Keyed by the label the portal sees, so two
  // assignments that format the same also share one notefil; voices that
  // differ only by clef get the clef in their label and stay apart.
  const parts = files.flatMap((f) =>
    f.pageCategory === "instrument" && f.assignedInstrument
      ? [{ f, assigned: f.assignedInstrument }]
      : [],
  )
  const labelOf = voiceLabeler(parts.map((p) => p.assigned))
  const buckets = new Map<string, F[]>()
  for (const { f, assigned } of parts) {
    const key = labelOf(assigned)
    buckets.set(key, [...(buckets.get(key) ?? []), f])
  }

  const usedNames = new Set(result.map((p) => p.filename.toLowerCase()))
  for (const [key, bucket] of buckets) {
    const pages = inShownOrder(bucket)
    const custom = pages
      .map((p) => (p.assignedInstrument ? customVoiceName(voiceNames, p.assignedInstrument) : null))
      .find((n) => n !== null)
    let filename = buildNotefilFilename(custom ?? key)
    if (usedNames.has(filename.toLowerCase())) filename = buildNotefilFilename(`${filename} (${key})`)
    usedNames.add(filename.toLowerCase())
    result.push({
      key,
      filename,
      gruppe: mapGruppe(pages[0].assignedInstrument?.group),
      stemme: flexVoiceName(pages[0].assignedInstrument) ?? key,
      members: sharedMemberLabels(pages[0].assignedInstrument),
      ...(hasNoStandardName(pages[0].assignedInstrument) ? { other: true } : {}),
      files: pages,
      fingerprint: partFingerprint(pages),
    })
  }

  return result
}

/** How many of a voice's pages a trimmed part sends. */
export interface TrimmedPart {
  sent: number
  total: number
}

/**
 * Split the plan by the director's choice of pages. With `approved`, a part
 * goes up with only the pages a member approved:
 *
 * - every page approved: sent as it is;
 * - some approved: sent with only those (`trimmed`), its fingerprint taken
 *   over the pages it sends;
 * - none approved: `held` (not sent, its file in the portal stays).
 *
 * A trimmed part is held as well when the entry already has a file of ours
 * for it with more pages (or a count we never recorded): a re-sync must not
 * replace a whole part with a shorter one.
 *
 * Runs after `planNotefils` on the whole set, so the voice labels (and so the
 * part keys earlier syncs recorded) do not depend on which pages are approved.
 */
export function choosePages<F extends PlanFile>(
  plans: ReadonlyArray<NotefilPlan<F>>,
  pages: SyncPages,
  parts: ReadonlyArray<ExternalPart> = [],
): { send: NotefilPlan<F>[]; held: NotefilPlan<F>[]; trimmed: Record<string, TrimmedPart> } {
  if (pages === "all") return { send: [...plans], held: [], trimmed: {} }
  const byKey = new Map(parts.map((p) => [p.key, p]))
  const send: NotefilPlan<F>[] = []
  const held: NotefilPlan<F>[] = []
  const trimmed: Record<string, TrimmedPart> = {}
  for (const plan of plans) {
    const approved = plan.files.filter((f) => f.approved === true)
    if (approved.length === plan.files.length) {
      send.push(plan)
      continue
    }
    const previous = byKey.get(plan.key)
    const shrinks =
      previous !== undefined &&
      !previous.kept &&
      (previous.pages === undefined || previous.pages > approved.length)
    if (approved.length === 0 || shrinks) {
      held.push(plan)
      continue
    }
    send.push({ ...plan, files: approved, fingerprint: partFingerprint(approved) })
    trimmed[plan.key] = { sent: approved.length, total: plan.files.length }
  }
  return { send, held, trimmed }
}

/**
 * Compare the plan with what earlier syncs uploaded. A part is `unchanged`
 * when its pages are byte-for-byte the same in the same order: a better scan
 * preferred over the old one, a rotate or crop, a page added, removed or
 * moved all change the fingerprint and make it `changed`, and so does a new
 * file name (the voice was renamed). A voice whose shown order changed (a new
 * analysis, a better order rule, or an upload from when files followed scan
 * order) is `changed` too: the file in the archive no longer reads as the
 * set's page does. A part whose voice the entry already had
 * (`kept`) stays `unchanged`: that file is not ours.
 */
export function diffNotefils<F extends PlanFile>(
  plans: ReadonlyArray<NotefilPlan<F>>,
  parts: ReadonlyArray<ExternalPart>,
): PlannedPart<F>[] {
  const byKey = new Map(parts.map((p) => [p.key, p]))
  return plans.map((plan) => {
    const previous = byKey.get(plan.key) ?? null
    const sameName = !previous || uploadedFilename(previous) === plan.filename
    const change: PartChange = !previous
      ? "new"
      : previous.kept || (previous.fingerprint === plan.fingerprint && sameName)
        ? "unchanged"
        : "changed"
    return { plan, change, previous }
  })
}

/** The name a part went up under. Parts from before renamed voices did not
 *  record it: they were named after their key, the cover "Forside". */
function uploadedFilename(part: ExternalPart): string {
  if (part.filename) return part.filename
  if (part.key === COVER_KEY) return buildCoverFilename()
  if (part.key === SCORE_KEY) return buildScoreFilename()
  return buildNotefilFilename(part.key)
}

/** The summary the director sees before a sync: voice keys per change. */
export interface SyncChanges {
  added: string[]
  changed: string[]
  unchanged: number
  /** Parts not sent: no page approved, or fewer approved pages than the
   *  file already in the entry (`choosePages`). */
  held: string[]
  /** The held parts the entry already has a file of ours for: that file
   *  stays as it is. */
  heldInArchive?: string[]
  /** Parts sent without the pages nobody approved (`choosePages`). */
  trimmed: Record<string, TrimmedPart>
  /** Part key → the band's own voice name it goes into ("clarinet Bb 3" →
   *  "Clarinet 3"), when the check read the band's voice list. */
  names?: Record<string, string>
  /** Changed part key → what is different in it (`whyChanged`). Absent on a
   *  check stored before 2026-12-15. */
  why?: Record<string, PartChangeWhy>
}

/**
 * What is different in a changed part since its file went up.
 *
 * With the record's page list (`sent`) it compares page by page: the same id
 * with another hash was edited, an id the file lacks is new (or another scan,
 * where it stands in the place of a page that is gone), an id only the file
 * has was taken out, and the pages both have in another order were moved.
 *
 * A record from before the list has only the fingerprint. Every part went up
 * in scan order until the upload followed the set's page (2026-12-15), so
 * when the plan's pages in scan order give that fingerprint, the pages are
 * the same and only the order is new. Otherwise the page count, when it
 * differs, is all there is.
 */
export function whyChanged<F extends PlanFile>(plan: NotefilPlan<F>, previous: ExternalPart): PartChangeWhy {
  const renamed: PartChangeWhy = uploadedFilename(previous) === plan.filename ? {} : { renamed: true }
  if (previous.fingerprint === plan.fingerprint) return renamed
  const pages = previous.sent ? comparePages(sentPagesOf(plan), previous.sent) : fromFingerprint(plan, previous)
  return { ...renamed, ...(Object.keys(pages).length > 0 ? pages : { unknown: true }) }
}

/** What a record with no page list can tell: the order alone, or the count. */
function fromFingerprint<F extends PlanFile>(plan: NotefilPlan<F>, previous: ExternalPart): PartChangeWhy {
  const now = plan.files.map((f) => f.fileId)
  const scan = [...plan.files].sort(bySortOrder)
  if (partFingerprint(scan) === previous.fingerprint) return orderChange(scan.map((f) => f.fileId), now, now)
  const before = previous.pages
  return before === undefined || before === now.length ? {} : { count: { now: now.length, before } }
}

function comparePages(now: ReadonlyArray<SentPage>, before: ReadonlyArray<SentPage>): PartChangeWhy {
  const hashBefore = new Map(before.map((p) => [p.id, p.hash]))
  const ids = new Set(now.map((p) => p.id))
  const places = (keep: (page: SentPage, at: number) => boolean): number[] =>
    now.flatMap((page, at) => (keep(page, at) ? [at + 1] : []))
  const isNew = (page: SentPage) => !hashBefore.has(page.id)
  // Another scan of the page: it stands where the file has a page that is gone.
  const tookPlace = (page: SentPage, at: number) => isNew(page) && at < before.length && !ids.has(before[at].id)
  const rescanned = places(tookPlace)
  const added = places((page, at) => isNew(page) && !tookPlace(page, at))
  const edited = places((page) => !isNew(page) && hashBefore.get(page.id) !== page.hash)
  const removed = before.filter((p) => !ids.has(p.id)).length - rescanned.length
  return {
    ...(edited.length > 0 ? { edited } : {}),
    ...(rescanned.length > 0 ? { rescanned } : {}),
    ...(added.length > 0 ? { added } : {}),
    ...(removed > 0 ? { removed } : {}),
    ...orderChange(
      before.map((p) => p.id).filter((id) => ids.has(id)),
      now.map((p) => p.id).filter((id) => hashBefore.has(id)),
      now.map((p) => p.id),
    ),
  }
}

/** Whether the pages both lists hold lie in another order, and which two
 *  changed place when it is exactly two. Places are counted in `all`. */
function orderChange(before: ReadonlyArray<string>, after: ReadonlyArray<string>, all: ReadonlyArray<string>): PartChangeWhy {
  const moved = after.filter((id, at) => before[at] !== id)
  if (moved.length === 0) return {}
  if (moved.length !== 2) return { reordered: true }
  return { reordered: true, swapped: [all.indexOf(moved[0]) + 1, all.indexOf(moved[1]) + 1] }
}

/** A plan's pages as the record keeps them (`ExternalPart.sent`). */
export function sentPagesOf(plan: NotefilPlan): SentPage[] {
  return plan.files.map((f) => ({ id: f.fileId, hash: f.contentHash }))
}

export function summarizeChanges(
  planned: ReadonlyArray<PlannedPart>,
  held: ReadonlyArray<NotefilPlan> = [],
  trimmed: Record<string, TrimmedPart> = {},
  parts: ReadonlyArray<ExternalPart> = [],
): SyncChanges {
  const ours = new Set(parts.filter((p) => !p.kept).map((p) => p.key))
  return {
    added: planned.filter((p) => p.change === "new").map((p) => p.plan.key),
    changed: planned.filter((p) => p.change === "changed").map((p) => p.plan.key),
    unchanged: planned.filter((p) => p.change === "unchanged").length,
    held: held.map((p) => p.key),
    heldInArchive: held.filter((p) => ours.has(p.key)).map((p) => p.key),
    trimmed: Object.fromEntries(
      planned.filter((p) => p.change !== "unchanged" && trimmed[p.plan.key]).map((p) => [p.plan.key, trimmed[p.plan.key]]),
    ),
    why: Object.fromEntries(
      planned.flatMap((p) => (p.change === "changed" && p.previous ? [[p.plan.key, whyChanged(p.plan, p.previous)]] : [])),
    ),
  }
}

/**
 * Whether the file an entry has under `voice` is one of ours that another part
 * of the set put there. Only a flex set has two parts under one voice, so for
 * any other part a file under its voice is the band's, and is kept.
 */
export function isSiblingFile(plan: NotefilPlan, voice: string, parts: ReadonlyArray<ExternalPart>): boolean {
  if (plan.stemme === plan.key) return false
  return parts.some((p) => !p.kept && p.key !== plan.key && p.label.toLowerCase() === voice.toLowerCase())
}

/** Record a part as uploaded, replacing any earlier record with its key. */
export function recordPart(
  parts: ReadonlyArray<ExternalPart>,
  part: ExternalPart,
): ExternalPart[] {
  return [...parts.filter((p) => p.key !== part.key), part]
}

export function partFingerprint(files: ReadonlyArray<Pick<PlanFile, "contentHash">>): string {
  return createHash("sha256")
    .update(files.map((f) => f.contentHash).join("\n"))
    .digest("hex")
}

/** Narrow a stored `note_sets.external_parts` value, dropping anything malformed. */
export function readExternalParts(value: unknown): ExternalPart[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((v: unknown) => {
    if (typeof v !== "object" || v === null) return []
    const { key, label, filename, notefilId, fingerprint, uploadedAt, kept, pages, sent } = v as Record<string, unknown>
    if (typeof key !== "string" || typeof fingerprint !== "string") return []
    return [
      {
        key,
        label: typeof label === "string" ? label : key,
        ...(typeof filename === "string" ? { filename } : {}),
        notefilId: typeof notefilId === "string" ? notefilId : null,
        fingerprint,
        uploadedAt: typeof uploadedAt === "string" ? uploadedAt : "",
        ...(kept === true ? { kept: true } : {}),
        ...(typeof pages === "number" ? { pages } : {}),
        ...(Array.isArray(sent) && sent.every(isSentPage) ? { sent } : {}),
      },
    ]
  })
}

function isSentPage(value: unknown): value is SentPage {
  if (typeof value !== "object" || value === null) return false
  const { id, hash } = value as Record<string, unknown>
  return typeof id === "string" && typeof hash === "string"
}

/** Parts a sync that started at `since` uploaded (not kept, not from an earlier sync). */
export function partsSentSince(parts: ReadonlyArray<ExternalPart>, since: Date): number {
  return parts.filter((p) => !p.kept && Date.parse(p.uploadedAt) >= since.getTime()).length
}

function bySortOrder(a: PlanFile, b: PlanFile): number {
  return a.sortOrder - b.sortOrder
}

/**
 * A voice's pages in the order the set's page shows them (docs/spec.md,
 * *Page order within a voice*), so the file in the archive reads like the
 * voice a member reviewed. Scan order is not reliable: a stack fed back sides
 * first has page 2 before page 1.
 *
 * Only `sortPagesInPart` decides, and it gets what the set's page gives it:
 * all of the voice's pages at once, in scan order. Its rules take the whole
 * voice (a song book, a hint only some pages carry), so comparing two pages
 * at a time here could give another order than the page shows.
 */
function inShownOrder<F extends PlanFile>(pages: ReadonlyArray<F>): F[] {
  return sortPagesInPart(
    [...pages].sort(bySortOrder).map((file) => ({
      id: file.fileId,
      sortOrder: file.sortOrder,
      assignedInstrument: file.assignedInstrument,
      analysis: file.analysis ?? undefined,
      file,
    })),
  ).map((p) => p.file)
}
