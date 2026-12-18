import type { AssignedInstrument, PageEntry } from "@/app/_components/types"
import type { VoiceNames } from "@/lib/voice-names"

/**
 * Which pages a sync sends, as the director chose it: `approved` sends a part
 * only when a member approved every page of it, `all` sends every page that
 * has a voice (or is the score).
 */
export type SyncPages = "approved" | "all"

export function readSyncPages(value: unknown): SyncPages {
  return value === "approved" ? "approved" : "all"
}

/**
 * The single contract between Notegruva's pipeline and any external system.
 * Today's implementation is `BrowserSink`; a future `ApiSink` can replace it
 * without touching call sites. See `docs/specs/third-party-ingest.md`.
 */
export interface NoteSetSink {
  ingest(payload: IngestPayload, opts: IngestOptions): Promise<IngestResult>
  verifySession(): Promise<SessionStatus>
}

export interface IngestPayload {
  noteSetId: string
  /** WorkOS org that owns the note set — scopes the sink's note_sets writes. */
  orgId: string
  /**
   * The entry to upload into: the set's own from an earlier sync, or an
   * existing entry the director chose (or that matched without doubt) for a
   * first upload. The sink keeps it and uploads only the parts that are new or
   * changed since `parts`; a new part whose voice the entry already has is
   * left alone.
   */
  externalId: string | null
  /**
   * Whether Notegruva made `externalId`'s entry (`note_sets.external_entry_created`).
   * Null: no entry yet, or one linked before this was recorded.
   */
  entryCreated: boolean | null
  /**
   * The set's own voice check (`note_sets.voice_summary`) says every voice
   * the overview lists is there and none looks short. Drives the entry's
   * `Komplett` flag (`styreportalen/complete-flag.ts`).
   */
  voicesComplete: boolean
  /** What earlier syncs put in the entry (`note_sets.external_parts`). */
  parts: ReadonlyArray<ExternalPart>
  /** Voices a member renamed (`note_sets.voice_names`): their file names. */
  voiceNames: VoiceNames
  title: string
  composer: string[]
  lyricist: string[]
  arranger: string[]
  recordingArtist: string[]
  /**
   * Cleaned, ready-to-upload files in display order. Cover first, then
   * overview pages, then instrument pages grouped by instrument.
   */
  files: ReadonlyArray<IngestFile>
  /**
   * Which pages to send: `approved` only the pages a member approved (a part
   * with none is held back), `all` every part with all its pages
   * (`notefil-plan.ts`, `choosePages`).
   */
  pages: SyncPages
}

export interface IngestFile {
  fileId: string
  fileName: string
  contentType: string
  contentBuffer: Buffer
  pageCategory: "cover" | "overview" | "score" | "instrument"
  assignedInstrument: AssignedInstrument | null
  sortOrder: number
  /** sha256 of `contentBuffer`, feeds the part fingerprint. */
  contentHash: string
  /** A member approved this page in page review (`files.page_approved_at`). */
  approved: boolean
  /** The page's stored analysis (`files.clean_analysis`). It holds what the
   *  order of a voice's pages is read from (`lib/page-order.ts`), so the
   *  upload can put a voice's file in the order the set's page shows. */
  analysis: PageEntry["analysis"] | null
}

/**
 * One part (one notefil) a sync put in the remote entry. Stored on
 * `note_sets.external_parts` so the next sync can upload only the difference:
 * a part whose fingerprint still matches is left alone, a changed one is
 * replaced, a new one is added. Parts that no longer exist in Notegruva stay
 * here and in the portal; the sync never deletes them.
 */
export interface ExternalPart {
  /** `"cover"`, or the voice key (`voiceLabeler`). */
  key: string
  /** The portal voice the file is tagged with (the panel label it matched). */
  label: string
  /** The file name it was uploaded under. Absent on parts from before
   *  renamed voices: those were named after `key`. */
  filename?: string
  /** The portal's id for the notefil (its file-list row), when we read it. */
  notefilId: string | null
  /** Hash over the part's page hashes in order (`partFingerprint`). */
  fingerprint: string
  uploadedAt: string
  /**
   * The entry already had a file for this voice (made by hand, or by another
   * note set), so we kept that file and uploaded nothing. A kept part is never
   * replaced by a later sync.
   */
  kept?: boolean
  /** How many pages the uploaded file has. Absent on parts from before
   *  2026-12-02 and on kept parts. `choosePages` holds a trimmed part back
   *  rather than replace a longer file (or one of unknown length). */
  pages?: number
  /** The file's pages in the order they were sent. Absent on parts from
   *  before 2026-12-15 and on kept parts. The fingerprint decides whether a
   *  part is sent again; this only says what changed in it (`whyChanged`). */
  sent?: SentPage[]
}

/**
 * What is different in a part since its file went up: what the question
 * before a re-sync says about a voice it replaces (`whyChanged`). A page
 * number is the page's place in the part as it is sent now, which is the
 * order the set's page shows.
 */
export interface PartChangeWhy {
  /** The file name is new: the voice was renamed. */
  renamed?: true
  /** Pages the file already has lie in another order. */
  reordered?: true
  /** With `reordered`, when exactly two pages changed place: their places. */
  swapped?: [number, number]
  /** The same pages with other bytes: rotated, cropped or cleaned again. */
  edited?: number[]
  /** Another scan stands where the file has a page that is gone. */
  rescanned?: number[]
  /** Pages the file does not have. */
  added?: number[]
  /** How many of the file's pages are gone from the part. */
  removed?: number
  /** From a record with no page list, when the count differs. */
  count?: { now: number; before: number }
  /** The pages changed and the record cannot say how (it has no page list,
   *  and it is not the order alone or the count). */
  unknown?: true
}

/** One page of an uploaded file: which page it is and what its bytes were. */
export interface SentPage {
  /** `files.id`: tells the same page, edited, from another scan in its place. */
  id: string
  /** sha256 of the cleaned page as sent (`IngestFile.contentHash`). */
  hash: string
}

export interface IngestOptions {
  signal?: AbortSignal
  onProgress?: (step: IngestProgress) => void
  /**
   * Called when a failed sync starts storing its debug bundle. That reports
   * no step and takes minutes after a long sync (the trace grows with it),
   * so the queue's stall watch gives it more time.
   */
  onDebugCapture?: () => void
  /**
   * Voice keys (`voiceLabeler`) the director agreed to create in the
   * portal before the upload. Empty or absent: create none.
   */
  createVoices?: ReadonlyArray<string>
}

export interface IngestResult {
  externalId: string
  externalUrl: string
  ingestedAt: Date
  /** Parts that did not reach the portal, for the director to see. */
  warnings: IngestWarning[]
}

/**
 * A part the sync left out or could not finish. `missing-voice`: the band has
 * no such voice and none was created. `create-failed`: we tried to create it
 * and the portal refused (usually no admin rights). `old-file-kept`: the new
 * version is uploaded but the old file could not be deleted, so the entry has
 * both. `kept-existing`: the entry already had a file for this voice, so ours
 * was not uploaded. `not-approved`: the director chose to send only approved
 * pages, and this part has none, or fewer than the file already in the entry,
 * so it was held back. `pages-left-out`: the part went up without its pages
 * nobody approved (the voice is there, so it does not stop `Komplett`).
 */
export interface IngestWarning {
  kind:
    | "missing-voice"
    | "create-failed"
    | "old-file-kept"
    | "kept-existing"
    | "not-approved"
    | "pages-left-out"
  voice: string
  message: string
}

/**
 * Progress events the sink reports as it goes (the sync queue stores them on
 * the set for the pages to show). `fileIndex/total` is
 * optional and used when a step iterates over files — the per-voice ingest
 * loop sends it for both `upload` (uploading file N of M) and
 * `assign-voices` (linking voice N of M).
 */
export interface IngestProgress {
  type: "step"
  step: IngestStep
  fileIndex?: number
  total?: number
  /** On `upload`: the part being sent (`"cover"` or the voice key). */
  voice?: string
}

export type IngestStep =
  | "rehydrate"
  | "create-voices"
  | "create-entry"
  | "read-entry"
  | "upload"
  | "assign-voices"
  | "delete-old"
  | "read-back"

export type SessionStatus =
  | { state: "valid"; lastSeenValidAt: Date }
  | { state: "expired" }
  | { state: "missing" }
