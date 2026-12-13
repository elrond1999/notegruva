import { useState } from "react"
import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Flex, IconButton } from "@radix-ui/themes"
import { TopBarBrand } from "./top-bar-brand"
import { GearIcon } from "./gear-icon"
import { FilesNavLinkView } from "./files-nav-link-view"
import { HeaderStatsView } from "./header-stats-view"
import { headerFacts } from "./header-stats-model"
import type { SyncQueueItem } from "./sync-queue-model"
import { activityPill, NO_ACTIVITY, type Activity, type IntakeItem } from "./activity-model"
import { ActivityPillView } from "./activity-pill-view"
import { bulkQueueItem, type BulkSyncRun } from "./bulk-sync-model"

export default { title: "Activity Pill" } satisfies Meta

const FACTS = headerFacts({ published: 42, pages: 1432 })
const NOW = Date.parse("2026-10-28T12:00:00Z")
const ago = (ms: number) => new Date(NOW - ms).toISOString()

function item(id: string, title: string, status: SyncQueueItem["status"], patch: Partial<SyncQueueItem> = {}): SyncQueueItem {
  return { id, title, status, progress: null, error: null, externalUrl: null, leftOut: 0, finishedAt: null, ...patch }
}

const running = item("a", "In The Bleak Midwinter", "running", {
  progress: {
    plan: { createVoices: 0, newEntry: false },
    trail: { current: { step: "upload", fileIndex: 7, total: 19 }, seen: ["connect", "files"], fileTotal: 19 },
  },
})
const queue: SyncQueueItem[] = [
  item("d", "Stille natt", "done", { finishedAt: ago(4 * 60_000), externalUrl: "https://example.org/entry/1" }),
  running,
  item("b", "A Christmas Suite", "queued"),
  item("c", "Gabriel's Message", "queued"),
]
const ended: SyncQueueItem[] = [
  item("d", "Stille natt", "done", { finishedAt: ago(10_000), externalUrl: "https://example.org/entry/1" }),
  item("e", "Bohemian Rhapsody", "done", { finishedAt: ago(20_000), leftOut: 1, externalUrl: "https://example.org/entry/2" }),
  item("f", "Highland Cathedral", "failed", {
    finishedAt: ago(30_000),
    error: { code: "UPLOAD_FAILED", message: "Filen ble ikke lagret i Styreportalen" },
  }),
]
/** Just after "Last opp": the server checks the set against the portal. */
const checking = item("g", "Loch Lomond", "checking")
/** A check behind the job that runs: the sync machine does one at a time. */
const checkWaiting = item("k", "The winner takes it all", "checking", { waiting: true })
/** The check found something to choose: the upload waits for the answer. */
const needsAnswer = item("h", "Sæterjentens Søndag", "confirm", {
  confirm: {
    pages: "approved",
    voices: [
      { key: "flugelhorn:2", name: "Flygelhorn 2", gruppe: "Messing" },
      { key: "baritone:2", name: "Baryton 2", gruppe: "Messing" },
    ],
    changes: null,
    match: {
      noteSetId: "h",
      candidates: [
        {
          externalId: "abc1234567",
          title: "Sæterjentens Søndag",
          arranger: "Ole Bull",
          archiveNumber: "112",
          fileCount: 14,
          noteSetId: null,
        },
      ],
      suggested: "abc1234567",
      sameAs: null,
    },
  },
})
/**
 * "Last opp alle godkjente": one stored run for all the sets
 * (bulk-sync-model.ts), one row until they are queued.
 */
const bulkBase = {
  id: "run-1",
  startedAt: ago(8_000),
  pages: "approved" as const,
  sets: [
    { id: "s1", title: "Loch Lomond" },
    { id: "s2", title: "Stille natt" },
    { id: "s3", title: "Sæterjentens Søndag" },
    { id: "s4", title: "Loch Lomond" },
  ],
}
const bulkChecking = bulkQueueItem({ ...bulkBase, state: "checking", takenAt: bulkBase.startedAt })
const bulkConfirm: BulkSyncRun = {
  ...bulkBase,
  state: "confirm",
  voices: [
    { key: "flugelhorn:2", name: "Flygelhorn 2", gruppe: "Messing" },
    { key: "baritone:2", name: "Baryton 2", gruppe: "Messing" },
  ],
  matches: [
    {
      noteSetId: "s3",
      candidates: [
        {
          externalId: "abc1234567",
          title: "Sæterjentens Søndag",
          arranger: "Ole Bull",
          archiveNumber: "112",
          fileCount: 14,
          noteSetId: null,
        },
      ],
      suggested: "abc1234567",
      sameAs: null,
    },
    { noteSetId: "s4", candidates: [], suggested: null, sameAs: "s1" },
  ],
}
const bulkNeedsAnswer = bulkQueueItem(bulkConfirm)
const bulkFailed = bulkQueueItem({
  ...bulkBase,
  state: "failed",
  endedAt: ago(20_000),
  error: { code: "SESSION_EXPIRED", message: "Styreportalen-pålogging mangler eller er utløpt" },
})
const allDone = ended.filter((i) => i.status === "done")

const printer: IntakeItem = { id: "p", channel: "sftp", state: "receiving", files: 14, pages: 31, processed: 9 }
const sorting: IntakeItem = { ...printer, state: "sorting", processed: 31 }
const reading = [
  { id: "r1", title: "Libertango", pipelineStatus: "analyzing" },
  { id: "r2", title: null, pipelineStatus: "file_processing" },
]
const sync = (items: SyncQueueItem[]): Activity => ({ ...NO_ACTIVITY, sync: items })

/** A copy of the real top bar, so the pill is seen next to its neighbours. */
function Bar({
  activity,
  startOpen = false,
  canCancel = true,
  focusId = null,
}: {
  activity: Activity
  startOpen?: boolean
  canCancel?: boolean
  focusId?: string | null
}) {
  const [open, setOpen] = useState(startOpen)
  const [shown, setShown] = useState(activity)
  const pill = activityPill(shown, new Set(), NOW) ?? activityPill(activity, new Set(), NOW)
  return (
    <div style={{ minHeight: 560 }}>
      <header className="top-bar">
        <TopBarBrand />
        <HeaderStatsView facts={FACTS} index={0} open={false} onOpenChange={() => undefined} />
        <Flex align="center" gap="3" style={{ marginLeft: "auto" }}>
          {pill && (
            <ActivityPillView
              pill={pill}
              activity={shown}
              open={open}
              onOpenChange={setOpen}
              focusId={focusId}
              canCancel={canCancel}
              onCancel={(id) => setShown((a) => ({ ...a, sync: a.sync.filter((i) => i.id !== id) }))}
              onStopRun={(id) => setShown((a) => ({ ...a, processing: a.processing.filter((i) => i.id !== id) }))}
              onConfirm={(answered) =>
                setShown((a) => ({
                  ...a,
                  // A bulk run's answer puts each of its sets in the queue.
                  sync: a.sync.flatMap((i) =>
                    i.id !== answered.id
                      ? [i]
                      : i.bulk
                        ? i.bulk.sets.map((s) => item(s.id, s.title, "queued"))
                        : [item(i.id, i.title ?? "", "queued")],
                  ),
                }))
              }
            />
          )}
          <FilesNavLinkView unsorted={12} />
          <IconButton size="1" variant="soft" color="gray" aria-label="Innstillinger">
            <GearIcon />
          </IconButton>
        </Flex>
      </header>
    </div>
  )
}

/** Nothing runs: the bar is the brand, the facts, Filer and the cog. */
export const Quiet: StoryFn = () => <Bar activity={NO_ACTIVITY} />

/** The printer is sending: the pill says so on every page. */
export const PrinterSending: StoryFn = () => <Bar activity={{ ...NO_ACTIVITY, intake: [printer] }} />

/** Everything at once, opened: arriving files, sets being read, and the upload queue. */
export const BusyOpen: StoryFn = () => (
  <Bar activity={{ intake: [sorting], processing: reading, sync: queue }} startOpen />
)

/** A member sees the same, but cannot stop anything. */
export const BusyOpenMember: StoryFn = () => (
  <Bar activity={{ intake: [sorting], processing: reading, sync: queue }} startOpen canCancel={false} />
)

export const Uploading: StoryFn = () => <Bar activity={sync(queue)} />

export const UploadingOpen: StoryFn = () => <Bar activity={sync(queue)} startOpen />

/** Just after "Last opp" on a set's page: the app went back to the list and
 *  opened the queue with that set's row marked (here the queued "A Christmas Suite"). */
export const JustQueued: StoryFn = () => <Bar activity={sync(queue)} startOpen focusId="b" />

export const Failed: StoryFn = () => <Bar activity={sync(ended)} />

export const FailedOpen: StoryFn = () => <Bar activity={sync(ended)} startOpen />

export const Published: StoryFn = () => <Bar activity={sync(allDone)} />

/** "Last opp" was pressed and the page left: the check goes on, and shows here. */
export const CheckingOpen: StoryFn = () => <Bar activity={sync([checking, checkWaiting])} startOpen />

/** An upload runs: a new check waits its turn behind it, not beside it. */
export const CheckWaitsForUpload: StoryFn = () => <Bar activity={sync([running, checkWaiting])} startOpen />

/** The check waits for an answer: the pill asks for it on every page. */
export const NeedsAnswer: StoryFn = () => <Bar activity={sync([needsAnswer, running])} />

/** The answer is given in the popover, with the same form as on the set's page. */
export const NeedsAnswerOpen: StoryFn = () => <Bar activity={sync([needsAnswer, running])} startOpen />

/** A re-sync that found nothing new: said once, like a finished upload. */
export const NothingNewOpen: StoryFn = () => (
  <Bar activity={sync([item("i", "Stille natt", "done", { finishedAt: ago(10_000), unchanged: true })])} startOpen />
)

/** "Last opp alle godkjente" was pressed and the page left: the check of all four sets goes on. */
export const BulkChecking: StoryFn = () => <Bar activity={sync([bulkChecking])} />

export const BulkCheckingOpen: StoryFn = () => <Bar activity={sync([bulkChecking, running])} startOpen />

/** The bulk check found something to choose: one question for all the sets. */
export const BulkNeedsAnswer: StoryFn = () => <Bar activity={sync([bulkNeedsAnswer])} />

/**
 * The same form as on the home page: the voices to create once for every
 * set, an entry choice per set, and the set that follows another with the
 * same title. Answering queues every set.
 */
export const BulkNeedsAnswerOpen: StoryFn = () => <Bar activity={sync([bulkNeedsAnswer, running])} startOpen />

/** The bulk check could not read the portal: the login had expired. */
export const BulkCheckFailedOpen: StoryFn = () => <Bar activity={sync([bulkFailed])} startOpen />
