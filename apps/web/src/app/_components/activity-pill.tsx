"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { answerBulkRun, cancelBulkRun, cancelSync, queueSync, type EntryTargets } from "./external-sync"
import { nudgeSyncQueue, SHOW_SYNC_EVENT, SYNC_QUEUE_EVENT, type SyncQueueItem } from "./sync-queue-model"
import {
  activityPill,
  finishedKeys,
  isBusy,
  NO_ACTIVITY,
  type Activity,
  type ActivityPill as Pill,
} from "./activity-model"
import { ActivityPillView } from "./activity-pill-view"
import { useProcessingSteps, type StepView } from "./processing-steps"

/**
 * How often the pill looks while something runs, and while nothing does. Every
 * open tab polls, and each poll is a request on the `web` machine, so not
 * faster than this (docs/spec/processing-pipeline.md, *Client safe-to-leave contract*).
 */
const BUSY_POLL_MS = 10_000
const IDLE_POLL_MS = 30_000
/** Finished uploads this browser has seen in the popover (`finishedKey`), so their pill does not come back. */
const SEEN_KEY = "notegruva.sync-queue.seen"

function readSeen(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]")
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : [])
  } catch {
    return new Set()
  }
}

function writeSeen(seen: Set<string>): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-200)))
  } catch {
    // Private mode or blocked storage: the pill just shows the ending again.
  }
}

function parseActivity(body: unknown): Activity {
  const b = (body ?? {}) as Partial<Activity>
  return {
    intake: Array.isArray(b.intake) ? b.intake : [],
    processing: Array.isArray(b.processing) ? b.processing : [],
    sync: Array.isArray(b.sync) ? b.sync : [],
  }
}

/**
 * The header's activity pill (`ActivityPillView`). Polls `GET /api/activity`,
 * fast while something runs and slowly otherwise, and at once when a page
 * queues an upload (`nudgeSyncQueue`), comes back to the tab, or navigates.
 * Opening the popover marks the finished uploads as seen. An upload whose
 * check waits for an answer is answered here (`onConfirm`), a single set's
 * and a bulk upload's alike.
 */
export function ActivityPill({ canCancel }: { canCancel: boolean }) {
  const [activity, setActivity] = useState<Activity>(NO_ACTIVITY)
  // Whether the pill has its first answer, so the empty start is not taken
  // for "nothing is being processed".
  const [loaded, setLoaded] = useState(false)
  const [seen, setSeen] = useState<Set<string>>(() => new Set())
  const [now, setNow] = useState(0)
  const [open, setOpen] = useState(false)
  // The pill as it was when the popover opened, kept while it is open even
  // after marking the endings seen would hide it.
  const [held, setHeld] = useState<Pill | null>(null)
  // The upload a page just queued (`showSyncInQueue`): its row is marked
  // while the popover is open.
  const [focusId, setFocusId] = useState<string | null>(null)
  const pathname = usePathname()

  useEffect(() => setSeen(readSeen()), [])

  // Open the popover on a just-queued upload. It renders once the next poll
  // (nudged here) has the set in the queue.
  useEffect(() => {
    const onShow = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "string") return
      setFocusId(event.detail)
      setOpen(true)
      nudgeSyncQueue()
    }
    window.addEventListener(SHOW_SYNC_EVENT, onShow)
    return () => window.removeEventListener(SHOW_SYNC_EVENT, onShow)
  }, [])

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    // Only the latest poll schedules the next, so a nudge does not start a second loop.
    let generation = 0
    const poll = async () => {
      const mine = ++generation
      clearTimeout(timer)
      let next = IDLE_POLL_MS
      if (!document.hidden) {
        try {
          const res = await fetch("/api/activity")
          if (res.ok && !cancelled && mine === generation) {
            const fresh = parseActivity(await res.json())
            setActivity(fresh)
            setLoaded(true)
            setNow(Date.now())
            if (isBusy(fresh)) next = BUSY_POLL_MS
          }
        } catch {
          // Offline or a deploy: try again at the slow pace.
        }
      }
      if (!cancelled && mine === generation) timer = setTimeout(() => void poll(), next)
    }
    const onVisible = () => {
      if (!document.hidden) void poll()
    }
    void poll()
    window.addEventListener(SYNC_QUEUE_EVENT, onVisible)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      cancelled = true
      clearTimeout(timer)
      window.removeEventListener(SYNC_QUEUE_EVENT, onVisible)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [pathname])

  // The sets being read, in step with the set's page and the list pages
  // (processing-steps.ts): a step one of them sees first makes the pill ask at once.
  const stepView = useMemo<StepView | null>(
    () => (loaded ? Object.fromEntries(activity.processing.map((item) => [item.id, item.pipelineStatus])) : null),
    [activity.processing, loaded],
  )
  useProcessingSteps(stepView, nudgeSyncQueue)

  const pill = activityPill(activity, seen, now)
  const shown = pill ?? (open ? held : null)
  if (!shown) return null

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) {
      setFocusId(null)
      return
    }
    setHeld(pill)
    const marked = new Set([...seen, ...finishedKeys(activity)])
    setSeen(marked)
    writeSeen(marked)
  }

  const onCancel = async (id: string) => {
    // A bulk upload's row stands for its stored run, not for a set.
    const bulk = activity.sync.some((item) => item.id === id && item.bulk)
    setActivity((current) => ({ ...current, sync: current.sync.filter((item) => item.id !== id) }))
    if (bulk) await cancelBulkRun(id)
    else await cancelSync([id])
    nudgeSyncQueue()
  }

  // The answer to an upload whose check waits for one, given here instead of
  // on the set's page. The row turns into a queued upload at the next poll,
  // which `queueSync` asks for.
  const onConfirm = async (item: SyncQueueItem, keys: string[], targets: EntryTargets) => {
    if (item.bulk) {
      // One answer for every set of the run; the server queues them all.
      await answerBulkRun(item.id, keys, targets)
      return
    }
    await queueSync(
      [{ noteSetId: item.id, targetExternalId: targets[item.id] ?? null }],
      keys,
      item.confirm?.pages ?? "all",
    )
    nudgeSyncQueue()
  }

  const onStopRun = async (id: string) => {
    setActivity((current) => ({ ...current, processing: current.processing.filter((item) => item.id !== id) }))
    try {
      await fetch(`/api/dev/pipeline?id=${encodeURIComponent(id)}`, { method: "DELETE" })
    } finally {
      nudgeSyncQueue()
    }
  }

  return (
    <ActivityPillView
      pill={shown}
      activity={activity}
      open={open}
      onOpenChange={onOpenChange}
      focusId={focusId}
      canCancel={canCancel}
      onCancel={(id) => void onCancel(id)}
      onStopRun={(id) => void onStopRun(id)}
      onConfirm={(item, keys, targets) => void onConfirm(item, keys, targets)}
      LinkComponent={Link}
    />
  )
}
