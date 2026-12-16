/**
 * Where a note set stands in the digitalization workflow, as one value.
 *
 * The set's tables record several independent facts: the processing
 * pipeline's own state (`pipeline_status`), whether pages are still arriving,
 * what the last analysis found about voices (`voice_summary`), how far the
 * page review has come (the page verdicts), and the archive sync
 * (`external_ingest_status`). The director wants one answer to "where is this
 * set, and what is it waiting for?", so this module folds those facts into a
 * single status, in workflow order:
 *
 *   collecting → processing → missing_voices | in_review → reviewed
 *   → syncing → synced
 *
 * with `failed` for a pipeline run that did not finish. The status is
 * derived, never stored: every stage is a function of facts that are already
 * persisted, so it cannot drift from them, and new pages automatically move a
 * set back to the stage where someone has to look at it again. There is no
 * sign-off on the whole set: pages are approved one at a time, and the
 * upload sends the approved ones.
 *
 * Pure and client-safe. The home page, the set's own page and the files view
 * all go through `noteSetStatus()`, so they can never disagree.
 * See docs/use-cases.md, *Core concept: Note sets* → *Status*.
 */

export type NoteSetStatus =
  | "collecting"
  | "processing"
  | "failed"
  | "missing_voices"
  | "in_review"
  | "reviewed"
  | "syncing"
  | "synced"

/** The stages in workflow order, for anything that lists or counts them. */
export const NOTE_SET_STATUS_ORDER: readonly NoteSetStatus[] = [
  "collecting",
  "processing",
  "failed",
  "missing_voices",
  "in_review",
  "reviewed",
  "syncing",
  "synced",
]

/**
 * What the last analysis (or the last manual voice edit) found about the
 * set's voices. Persisted on `note_sets.voice_summary` by lib/voice-summary.ts
 * so the list pages can tell "missing voices" from "complete" without loading
 * every page. `missing` lists overview voices with no scan; `short` lists
 * voices that may be missing pages (see voice-completeness.ts).
 */
export interface VoiceSummary {
  found: number
  total: number
  missing: string[]
  short: string[]
  hasOverview: boolean
  /** A flex set with no instrument list: its part numbers are what the voices
   *  are checked against (voice-validation-summary.ts). Absent means false. */
  hasFlexParts?: boolean
  /**
   * Pages with no voice: the ones under "Ukategorisert" on the set's page
   * (`unplacedPages` in voice-validation-summary.ts). A warning only, it
   * never changes the status. Absent on a summary stored before the field
   * existed, which means "not known" and shows no warning.
   */
  unplaced?: number
  /**
   * The set holds a score and no part (`scoreOnly` in
   * voice-validation-summary.ts): nothing is missing, and the status says
   * "kun partitur". Absent means false.
   */
  scoreOnly?: boolean
}

/** The gist of a live voice validation (voice-validation-summary.ts), in the
 *  shape that is persisted. Structural, so this module stays client-safe. */
export function summarizeVoices(summary: {
  foundCount: number
  totalCount: number
  missingNames: string[]
  shortNames: string[]
  hasOverview: boolean
  hasFlexParts?: boolean
  unplacedCount?: number
  scoreOnly?: boolean
}): VoiceSummary {
  return {
    found: summary.foundCount,
    total: summary.totalCount,
    missing: summary.missingNames,
    short: summary.shortNames,
    hasOverview: summary.hasOverview,
    ...(summary.hasFlexParts ? { hasFlexParts: true } : {}),
    ...(summary.unplacedCount === undefined ? {} : { unplaced: summary.unplacedCount }),
    ...(summary.scoreOnly ? { scoreOnly: true } : {}),
  }
}

/** Whether the voices were checked against something: an overview page, or the
 *  part numbers of a flex set. Without it the total is only what was found. */
function hasVoicesToCheck(summary: VoiceSummary): boolean {
  return summary.hasOverview || summary.hasFlexParts === true
}

/**
 * The voice counts a list row shows and the row order uses: voices with a
 * scan, and voices on the overview page (or in a flex set's parts). With neither the total is 0,
 * also when the summary counts the scanned voices as its total (a set with
 * three voices and no overview is stored as 3 of 3). That 0 is what makes the
 * row say "Ingen oversiktsside" and sit below the sets that have one.
 */
export function overviewVoiceCounts(summary: VoiceSummary | null): { voicesFound: number; voicesTotal: number } {
  return {
    voicesFound: summary?.found ?? 0,
    voicesTotal: summary && hasVoicesToCheck(summary) ? summary.total : 0,
  }
}

export interface NoteSetStatusInput {
  pipelineStatus: string
  /** Pages in the set that are not ignored. */
  fileCount: number
  /** Pages are still arriving: the set is an open batch's staging set, or the
   *  browser is still uploading into it (the upload gate is held). */
  collecting: boolean
  voiceSummary: VoiceSummary | null
  /** Pages that still wait for a verdict: not ignored, not an older version,
   *  not the cover or the overview, and neither approved nor marked for a new
   *  scan (lib/note-set-review-sql.ts on the list pages). */
  unreviewedPages: number
  /** The newest `page_approved_at` among the set's pages: an approval after
   *  the last upload means there is something new to send. */
  latestApprovalAt: Date | null
  /** Last time batch sorting or a review decision added pages to the set. */
  pagesAddedAt: Date | null
  /** `created_at` of the newest page in the set, so a drop straight onto the
   *  set's own page counts as a change too. */
  latestPageAt: Date | null
  externalIngestStatus: "idle" | "queued" | "running" | "failed" | "done"
  externalIngestedAt: Date | null
}

/**
 * When the set's content last changed under the director: pages added by
 * sorting or a merge (`pagesAddedAt`, which is newer than the moved pages'
 * own `created_at`), or a page uploaded straight into the set.
 */
export function contentChangedAt(pagesAddedAt: Date | null, latestPageAt: Date | null): Date | null {
  if (pagesAddedAt === null) return latestPageAt
  if (latestPageAt === null) return pagesAddedAt
  return pagesAddedAt > latestPageAt ? pagesAddedAt : latestPageAt
}

/**
 * A sync stands only for the content it was given on. Pages that arrived
 * after it make it stale, and the set drops back to the stage where someone
 * looks at it again.
 */
export function isCurrent(stampedAt: Date | null, changedAt: Date | null): boolean {
  if (stampedAt === null) return false
  if (changedAt === null) return true
  return stampedAt >= changedAt
}

/** The newer of two times, either of which may be missing. */
function newer(a: Date | null, b: Date | null): Date | null {
  if (a === null) return b
  if (b === null) return a
  return a > b ? a : b
}

/** Whether the voice summary reports anything a human should look at. */
export function voicesIncomplete(summary: VoiceSummary | null): boolean {
  if (summary === null) return false
  return summary.missing.length > 0 || summary.short.length > 0
}

export function noteSetStatus(set: NoteSetStatusInput): NoteSetStatus {
  // A sync under way (or waiting in the server's queue) is the loudest
  // fact: the set is done and leaving.
  if (set.externalIngestStatus === "running" || set.externalIngestStatus === "queued") return "syncing"
  if (set.fileCount === 0 || set.collecting) return "collecting"
  if (set.pipelineStatus === "failed") return "failed"
  if (set.pipelineStatus !== "done") return "processing"

  // A page approved after the upload is something new to send, like a page
  // that arrived after it.
  const changedAt = newer(contentChangedAt(set.pagesAddedAt, set.latestPageAt), set.latestApprovalAt)
  if (set.externalIngestStatus === "done" && isCurrent(set.externalIngestedAt, changedAt)) {
    return "synced"
  }
  if (voicesIncomplete(set.voiceSummary)) return "missing_voices"
  return set.unreviewedPages > 0 ? "in_review" : "reviewed"
}

/**
 * One short line of detail for a status, where there is something to say:
 * which voices are missing, that the last sync failed, that there is no
 * overview to check against. Null when the label says it all.
 *
 * `voiceListShown` is for the set's own page: the bar above its voice table
 * already warns that there is no overview, and a fact has one place on a
 * page, so the line leaves it out there.
 */
export function noteSetStatusDetail(
  set: NoteSetStatusInput,
  status: NoteSetStatus,
  opts: { voiceListShown?: boolean } = {},
): string | null {
  const summary = set.voiceSummary
  switch (status) {
    case "processing":
      return processingStep(set.pipelineStatus)?.text ?? null
    case "missing_voices": {
      if (!summary) return null
      if (summary.missing.length > 0) return `mangler ${summary.missing.join(", ")}`
      const n = summary.short.length
      return `${n} ${n === 1 ? "stemme" : "stemmer"} kan mangle sider`
    }
    case "in_review":
    case "reviewed":
      if (status === "reviewed" && set.externalIngestStatus === "failed") return "forrige opplasting feilet"
      if (summary?.scoreOnly) return SCORE_ONLY_TEXT
      if (summary && !hasVoicesToCheck(summary)) {
        return opts.voiceListShown ? null : "ingen oversiktsside å sjekke mot"
      }
      if (summary && summary.total > 0) return `${summary.found} av ${summary.total} stemmer`
      return null
    default:
      return null
  }
}

/**
 * The steps of a run, in order: one per `pipeline_status` a set that is
 * processed passes through. Every place that says how far a set has come
 * (the set's page, the activity pill's list, the home page row, the badge's
 * tooltip) takes its words from here, so a step never has two names.
 * See docs/spec/note-set-status.md, *Processing steps*.
 */
export const PROCESSING_STEPS = [
  { pipelineStatus: "file_processing", text: "Leser sidene" },
  { pipelineStatus: "deduping", text: "Ser etter like sider" },
  { pipelineStatus: "analyzing", text: "Finner stemmene" },
  { pipelineStatus: "storing", text: "Lagrer" },
] as const

export interface ProcessingStep {
  /** 1 to `total`. */
  number: number
  total: number
  text: string
}

/** The step a set is at, or null when it is not being processed. */
export function processingStep(pipelineStatus: string | null | undefined): ProcessingStep | null {
  const index = PROCESSING_STEPS.findIndex((step) => step.pipelineStatus === pipelineStatus)
  if (index < 0) return null
  return { number: index + 1, total: PROCESSING_STEPS.length, text: PROCESSING_STEPS[index].text }
}

/** "Steg 3 av 4". */
export function stepCountText(step: ProcessingStep): string {
  return `Steg ${step.number} av ${step.total}`
}

/** The status detail of a set that holds only a score, no parts. */
export const SCORE_ONLY_TEXT = "kun partitur"

/** "1 side er endret", "5 sider er endret": image edits that wait for a
 *  re-analysis (lib/image-edits.ts). */
export function pendingImageEditsText(count: number): string {
  return `${count} ${count === 1 ? "side" : "sider"} er endret`
}

/** Why the upload is refused while image edits wait. */
export const PENDING_IMAGE_EDITS_REASON = "Analyser notesettet på nytt etter bildeendringene først"

/** "1 ukategorisert", "5 ukategorisert". */
export function unplacedPagesText(count: number): string {
  return `${count} ukategorisert`
}

/**
 * A warning that goes next to the status, on every surface that shows it:
 * the set has pages with no voice ("5 ukategorisert"). It never changes
 * the status and never blocks the upload; a set can be "Til gjennomgang"
 * and still carry it. Null when there is nothing to warn about, when the
 * stored summary does not know the count, and while the set is not analyzed
 * (collecting, processing, failed), since the count is then out of date.
 */
export function noteSetStatusWarning(set: NoteSetStatusInput, status: NoteSetStatus): string | null {
  if (status === "collecting" || status === "processing" || status === "failed") return null
  const unplaced = set.voiceSummary?.unplaced ?? 0
  return unplaced > 0 ? unplacedPagesText(unplaced) : null
}

/** Radix badge colors the status UI uses. */
export type NoteSetStatusColor = "gray" | "amber" | "red" | "orange" | "green" | "bronze"

/**
 * The director's words for each stage. `label` is the badge; `hint` is the
 * tooltip and the one-line explanation on the set's own page. `solid` marks
 * the end of the workflow: its badge is filled, so a published set stands
 * apart from every stage that still waits on someone.
 */
export const NOTE_SET_STATUS_TEXT: Record<
  NoteSetStatus,
  { label: string; color: NoteSetStatusColor; hint: string; solid?: boolean }
> = {
  collecting: {
    label: "Samler sider",
    color: "gray",
    hint: "Sidene er ikke ferdig lastet opp ennå",
  },
  processing: {
    label: "Behandles",
    color: "amber",
    hint: "Sidene rettes opp, leses og sorteres etter stemme",
  },
  failed: {
    label: "Feilet",
    color: "red",
    hint: "Behandlingen stoppet. Prøv på nytt fra menyen på notesettets side.",
  },
  missing_voices: {
    label: "Mangler stemmer",
    color: "orange",
    hint: "Noen stemmer mangler, eller kan mangle sider. Se over før du laster opp.",
  },
  in_review: {
    label: "Til gjennomgang",
    color: "green",
    hint: "Ingen kjente mangler. Se over sidene og godkjenn dem.",
  },
  reviewed: {
    label: "Klar til opplasting",
    color: "green",
    hint: "Alle sidene er vurdert. De godkjente sidene kan lastes opp til Styreportalen.",
  },
  syncing: {
    label: "Laster opp",
    color: "bronze",
    hint: "Lastes opp til Styreportalen nå",
  },
  synced: {
    label: "Publisert",
    color: "bronze",
    hint: "Lastet opp til Styreportalen",
    solid: true,
  },
}

/**
 * The one-line hint on the set's page when no detail line replaces it. A set
 * that is "Til gjennomgang" but carries a warning (pages with no voice,
 * pages that need a new scan) must not say "Ingen kjente mangler" right above
 * that warning, so it drops that part.
 */
export function noteSetStatusHint(status: NoteSetStatus, hasWarning: boolean): string {
  if (status === "in_review" && hasWarning) {
    return "Se over sidene og godkjenn dem."
  }
  return NOTE_SET_STATUS_TEXT[status].hint
}

/** Read a persisted `voice_summary` column; null for anything malformed. */
export function parseVoiceSummary(value: unknown): VoiceSummary | null {
  if (!value || typeof value !== "object") return null
  const v = value as Record<string, unknown>
  const strings = (x: unknown): string[] | null =>
    Array.isArray(x) && x.every((s) => typeof s === "string") ? (x as string[]) : null
  const missing = strings(v.missing)
  const short = strings(v.short)
  if (
    typeof v.found !== "number" ||
    typeof v.total !== "number" ||
    missing === null ||
    short === null ||
    typeof v.hasOverview !== "boolean"
  ) {
    return null
  }
  // `unplaced` came later: a row without it (or with a bad value) still reads.
  const unplaced =
    typeof v.unplaced === "number" && Number.isInteger(v.unplaced) && v.unplaced >= 0 ? v.unplaced : undefined
  return {
    found: v.found,
    total: v.total,
    missing,
    short,
    hasOverview: v.hasOverview,
    ...(v.hasFlexParts === true ? { hasFlexParts: true } : {}),
    ...(unplaced === undefined ? {} : { unplaced }),
    ...(v.scoreOnly === true ? { scoreOnly: true } : {}),
  }
}

/** Coerce a timestamp as a driver may hand it back (Date or ISO string). */
export function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value
  if (typeof value === "string" || typeof value === "number") {
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? null : d
  }
  return null
}
