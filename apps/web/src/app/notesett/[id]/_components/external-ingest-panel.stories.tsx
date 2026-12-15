import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { ExternalIngestStatusRow } from "./external-ingest-panel"
import type { ArchiveEntry, EntryTargets, SetMatch } from "@/app/_components/external-sync"
import type { IngestWarning, ProposedVoice, SyncChanges } from "./use-external-ingest"

export default { title: "External Ingest Status Row" } satisfies Meta

const base = {
  externalUrl: null,
  error: null,
  warnings: [],
  proposedVoices: [],
  changes: null,
  match: null,
  upToDate: false,
  waiting: false,
  pipelineDone: true,
  hasTitle: true,
  onCancel: () => {},
  onLoginDone: () => {},
  onConfirmVoices: (keys: string[], targets: EntryTargets) => console.log("confirm", keys, targets),
}

const proposed: ProposedVoice[] = [
  { key: "clarinet Bb 4", name: "Clarinet 4", gruppe: "Klarinett" },
  { key: "horn F 5", name: "Horn in F 5", gruppe: "Horn" },
  { key: "clarinet Bb solo", name: "Solo clarinet", gruppe: "Klarinett" },
  { key: "timpani 1", name: "Timpani", gruppe: "Slagverk" },
]

const warnings: IngestWarning[] = [
  { kind: "missing-voice", voice: "vocal 2", message: "Stemmen finnes ikke i Styreportalen" },
  {
    kind: "create-failed",
    voice: "clarinet Bb 4",
    message: "Kunne ikke opprette «Clarinet 4»: Mangler tilgang til å opprette stemmer i Styreportalen",
  },
]

const changes: SyncChanges = {
  added: ["horn F 3"],
  changed: ["percussion 1", "clarinet Bb 2", "trumpet Bb 1"],
  unchanged: 22,
  held: [],
  names: { "horn F 3": "Horn 3", "percussion 1": "Slagverk", "clarinet Bb 2": "Klarinett 2", "trumpet Bb 1": "Trompet 1" },
  why: {
    "percussion 1": { reordered: true, swapped: [2, 3] },
    "clarinet Bb 2": { edited: [2], added: [4] },
    "trumpet Bb 1": { unknown: true },
  },
}

const entry = (externalId: string, title: string, extra: Partial<ArchiveEntry> = {}): ArchiveEntry => ({
  externalId,
  title,
  arranger: null,
  archiveNumber: null,
  fileCount: null,
  noteSetId: null,
  ...extra,
})

const choice: SetMatch = {
  noteSetId: "ns1",
  suggested: "xRM082f6UkK3tz8mIMiN",
  candidates: [
    entry("xRM082f6UkK3tz8mIMiN", "Bruremarsj fra Lødingen", { archiveNumber: "1", fileCount: 12 }),
    entry("NsG0FcTek7Ze6dJ6VwUZ", "Bruremarsj fra Lødingen (kort)", {
      archiveNumber: "2",
      arranger: "Ola Nordmann",
      fileCount: 3,
      noteSetId: "ns0",
    }),
  ],
  sameAs: null,
}

/** A first upload that looks like an entry already in the archive: the director chooses. */
export const ConfirmEntryChoice: StoryFn = () => (
  <ExternalIngestStatusRow {...base} phase="confirm" match={choice} />
)

/** One entry to choose, in the same confirm as the voices to create. */
export const ConfirmEntryChoiceWithVoices: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="confirm"
    match={{ ...choice, candidates: choice.candidates.slice(0, 1) }}
    proposedVoices={proposed.slice(1, 2)}
  />
)

/** Uploaded into an existing entry that already had two of the voices. */
export const DoneKeptExisting: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="done"
    externalUrl="https://drift.styreportalen.no/notearchive/noteset/xRM082f6UkK3tz8mIMiN"
    warnings={[
      { kind: "kept-existing", voice: "cover", message: "Oppføringen har allerede «Partitur». Den filen er beholdt" },
      { kind: "kept-existing", voice: "horn F 1", message: "Oppføringen har allerede «Horn in F 1». Den filen er beholdt" },
    ]}
  />
)

export const ConfirmResync: StoryFn = () => (
  <ExternalIngestStatusRow {...base} phase="confirm" changes={changes} />
)

/** Many voices replaced for the same reason share one line. */
export const ConfirmResyncReordered: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="confirm"
    changes={{
      added: [],
      changed: ["Fløyte 1", "Fløyte 2", "Obo", "Klarinett 1", "Klarinett 2", "Altsaksofon 1", "Trompet 1", "Tuba"],
      unchanged: 16,
      held: [],
      why: {
        "Fløyte 1": { reordered: true, swapped: [1, 2] },
        "Fløyte 2": { reordered: true, swapped: [1, 2] },
        Obo: { reordered: true, swapped: [1, 2] },
        "Klarinett 1": { reordered: true, swapped: [1, 2] },
        "Klarinett 2": { reordered: true },
        "Altsaksofon 1": { reordered: true, swapped: [1, 2] },
        "Trompet 1": { reordered: true, swapped: [2, 3] },
        Tuba: { reordered: true, swapped: [1, 2] },
      },
    }}
  />
)

/** A check stored before the reasons were recorded: the replaced voices are only counted. */
export const ConfirmResyncCountOnly: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="confirm"
    changes={{ added: ["horn F 3"], changed: ["clarinet Bb 2"], unchanged: 22, held: [] }}
  />
)

export const ConfirmResyncWithVoices: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="confirm"
    changes={changes}
    proposedVoices={proposed.slice(1, 2)}
  />
)

export const DoneUpToDate: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="done"
    externalUrl="https://drift.styreportalen.no/notearchive/noteset/abc"
    upToDate
  />
)

export const DoneWithOldFileKept: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="done"
    externalUrl="https://drift.styreportalen.no/notearchive/noteset/abc"
    warnings={[
      ...warnings.slice(0, 1),
      {
        kind: "old-file-kept",
        voice: "clarinet Bb 2",
        message: "Den gamle filen ble ikke slettet (timeout). Slett den for hånd i Styreportalen",
      },
    ]}
  />
)

export const CheckingVoices: StoryFn = () => (
  <ExternalIngestStatusRow {...base} phase="checking-voices" />
)

/** Another Styreportalen job runs first, so the check has not started. */
export const CheckWaiting: StoryFn = () => (
  <ExternalIngestStatusRow {...base} phase="checking-voices" waiting />
)

export const ConfirmVoices: StoryFn = () => (
  <ExternalIngestStatusRow {...base} phase="confirm" proposedVoices={proposed} />
)

export const ConfirmOneVoice: StoryFn = () => (
  <ExternalIngestStatusRow {...base} phase="confirm" proposedVoices={proposed.slice(0, 1)} />
)

export const RunningElsewhere: StoryFn = () => <ExternalIngestStatusRow {...base} phase="running" />

export const DoneWithWarnings: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="done"
    externalUrl="https://drift.styreportalen.no/notearchive/noteset/abc"
    warnings={warnings}
  />
)

export const DoneClean: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="done"
    externalUrl="https://drift.styreportalen.no/notearchive/noteset/abc"
  />
)

export const Failed: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="failed"
    error={{ code: "UPLOAD_FAILED", message: "Portalen reagerte ikke på filvalget innen 15 s" }}
  />
)

export const FailedHalfway: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="failed"
    error={{
      code: "UPLOAD_FAILED",
      message: "Portalen reagerte ikke på filvalget innen 15 s",
      stoppedAt: { voice: "clarinet Bb 2", index: 22, total: 22, sent: 21 },
    }}
  />
)

/** Only approved pages on a first upload: two voices held back, one sent without a page. */
export const ConfirmApprovedOnly: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="confirm"
    changes={{
      added: ["score", "flute 1", "clarinet Bb 1", "horn F 1"],
      changed: [],
      unchanged: 0,
      held: ["clarinet Bb 2", "horn F 2"],
      trimmed: { "flute 1": { sent: 2, total: 3 } },
      names: { "clarinet Bb 1": "Clarinet 1", "clarinet Bb 2": "Clarinet 2", "horn F 1": "Horn in F 1", "horn F 2": "Horn in F 2" },
    }}
  />
)

/** Only approved pages on a re-sync: a voice already in the archive is held so its longer file stays. */
export const ConfirmApprovedOnlyResync: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="confirm"
    changes={{
      added: ["horn F 3"],
      changed: ["clarinet Bb 2"],
      unchanged: 18,
      held: ["clarinet Bb 1"],
      heldInArchive: ["clarinet Bb 1"],
      trimmed: {},
      names: { "clarinet Bb 1": "Clarinet 1", "clarinet Bb 2": "Clarinet 2", "horn F 3": "Horn in F 3" },
      why: { "clarinet Bb 2": { rescanned: [1] } },
    }}
  />
)

/** Uploaded with only approved pages: held-back and trimmed voices are named. */
export const DoneNotApproved: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="done"
    externalUrl="https://drift.styreportalen.no/notearchive/noteset/abc"
    warnings={[
      { kind: "not-approved", voice: "clarinet Bb 2", message: "Ingen av sidene er godkjent, så stemmen ble ikke lastet opp" },
      { kind: "not-approved", voice: "horn F 2", message: "Færre godkjente sider enn filen i Styreportalen, så den filen er beholdt" },
      { kind: "pages-left-out", voice: "flute 1", message: "2 av 3 sider" },
    ]}
  />
)

/** Every voice went up, some with only their approved pages: just a success
 *  line, no list of what stayed (the Holiday cheer feedback, 2026-12-02). */
export const DonePagesLeftOutOnly: StoryFn = () => (
  <ExternalIngestStatusRow
    {...base}
    phase="done"
    externalUrl="https://drift.styreportalen.no/notearchive/noteset/abc"
    warnings={[
      { kind: "pages-left-out", voice: "tuba 1", message: "2 av 3 sider" },
      { kind: "pages-left-out", voice: "trumpet Bb 1", message: "2 av 3 sider" },
      { kind: "pages-left-out", voice: "baritone 1 BC", message: "2 av 4 sider" },
    ]}
  />
)
