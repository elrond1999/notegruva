import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { BulkSyncView } from "./bulk-sync-view"
import type { BulkItem, BulkSyncState } from "./use-bulk-sync"

export default { title: "Bulk Sync" } satisfies Meta

const noop = () => {}

const item = (id: string, title: string, patch: Partial<BulkItem> = {}): BulkItem => ({
  id,
  title,
  state: "waiting",
  progress: null,
  error: null,
  warnings: [],
  ...patch,
})

const base: BulkSyncState = {
  phase: "idle",
  items: [],
  proposedVoices: [],
  matches: [],
  error: null,
  runId: null,
  waiting: false,
  queued: false,
  notApproved: [],
}

const view = (state: BulkSyncState, approvedCount = 4) => (
  <div style={{ maxWidth: 900, padding: 24 }}>
    <BulkSyncView
      approvedCount={approvedCount}
      state={state}
      onStart={noop}
      onConfirmVoices={noop}
      onCancel={noop}
      onDismiss={noop}
      onLoginDone={noop}
    />
  </div>
)

/** The button, before anything has run. */
export const Idle: StoryFn = () => view(base)

/** Some voices are new to the band's portal, across all four sets. */
export const ConfirmVoices: StoryFn = () =>
  view({
    ...base,
    phase: "confirm-voices",
    items: [item("a", "A Christmas Suite"), item("b", "Bohemian Rhapsody")],
    proposedVoices: [
      { key: "clarinet-4", name: "Clarinet 4", gruppe: "Klarinett" },
      { key: "horn-f-3", name: "Horn in F 3", gruppe: "Horn" },
    ],
  })

/**
 * Two sets look like entries already in the archive: the director chooses for
 * each. A third has the same title as the first set and follows it.
 */
export const ConfirmEntries: StoryFn = () =>
  view({
    ...base,
    phase: "confirm-voices",
    items: [
      item("a", "Bruremarsj fra Lødingen"),
      item("b", "Fresh"),
      item("c", "Bruremarsj fra Lødingen"),
    ],
    matches: [
      {
        noteSetId: "a",
        suggested: "xRM082f6UkK3tz8mIMiN",
        candidates: [
          {
            externalId: "xRM082f6UkK3tz8mIMiN",
            title: "Bruremarsj fra Lødingen",
            arranger: null,
            archiveNumber: "1",
            fileCount: 12,
            noteSetId: null,
          },
        ],
        sameAs: null,
      },
      {
        noteSetId: "b",
        suggested: null,
        candidates: [
          {
            externalId: "NsG0FcTek7Ze6dJ6VwUZ",
            title: "Fresh!",
            arranger: "Kari Hansen",
            archiveNumber: "2",
            fileCount: 1,
            noteSetId: null,
          },
        ],
        sameAs: null,
      },
      { noteSetId: "c", candidates: [], suggested: null, sameAs: "a" },
    ],
  })

/** Looking up voices and entries for three sets at once. */
export const CheckingVoices: StoryFn = () =>
  view({
    ...base,
    phase: "checking-voices",
    items: [item("a", "A Christmas Suite"), item("b", "Bohemian Rhapsody"), item("c", "Gabriel's Oboe")],
  })

/** The login ran out mid-run; the director logs in again. The rest of the run is in the queue pill. */
export const SessionExpired: StoryFn = () =>
  view({
    ...base,
    phase: "failed",
    error: { sessionExpired: true },
    items: [
      item("a", "A Christmas Suite", { state: "done" }),
      item("b", "Bohemian Rhapsody", {
        state: "failed",
        error: { code: "SESSION_EXPIRED", message: "Sesjonen er utløpt", sessionExpired: true },
      }),
      item("c", "Gabriel's Oboe", { state: "skipped" }),
    ],
  })

/** The voice check failed before any set was tried. */
export const CheckFailed: StoryFn = () =>
  view({
    ...base,
    phase: "failed",
    error: { code: "VOICE_CHECK_FAILED", message: "Kunne ikke lese stemmene i Styreportalen" },
    items: [item("a", "A Christmas Suite"), item("b", "Bohemian Rhapsody")],
  })

/** "Bare godkjente stemmer": two sets had no approved page. */
export const FinishedNotApproved: StoryFn = () =>
  view({
    ...base,
    phase: "finished",
    queued: true,
    notApproved: [
      { id: "a", title: "Yuletide festival" },
      { id: "b", title: "A Christmas Suite" },
    ],
  })
