"use client"

import { createContext, useContext, useState, useTransition, type ReactNode } from "react"
import { errorMessage } from "@/lib/error-message"
import type { NoteSetStatus } from "@/lib/note-set-status"
import { startBulkSync, useBulkSyncBusy } from "../notesett/_components/use-bulk-sync"
import type { SyncPages } from "./external-sync"
import { useNoteSetSearch } from "../notesett/_components/note-set-search"
import { useNoteSetSort } from "../notesett/_components/note-set-sort"
import { approveNoteSets, mergeNoteSets } from "../actions"
import { useMultiSelect } from "./use-multi-select"
import { SelectionBarView, SelectionCheckboxView, type SelectionBusy } from "./set-selection-view"

/**
 * Ticking note set cards on the home page to act on several at once: the
 * same main actions as one set's own page ("Godkjenn", "Last opp til
 * Styreportalen"), plus "Slå sammen" (the `mergeNoteSets` server action).
 * The provider holds the ticked ids and what the page knows about each set;
 * each card renders a `SelectionCheckbox`, and `SelectionBar` floats at the
 * bottom of the screen while anything is ticked. The ticking itself is the
 * product's one multi-select (`useMultiSelect`): shift-click ticks a run,
 * Cmd/Ctrl+A ticks every card, Escape unticks.
 */

/** What the bar needs to know about a set on the page to offer its actions. */
export interface SelectableSet {
  id: string
  status: NoteSetStatus
  title: string | null
}

interface SetSelectionState {
  selected: ReadonlySet<string>
  /** Tick or untick one set. With `range`, every set between the last one
   *  clicked and this one gets the last one's state instead. */
  toggle: (id: string, opts?: { range?: boolean }) => void
  clear: () => void
  /** Every set on the page, in page order. */
  sets: SelectableSet[]
  /** Whether a Styreportalen login is stored; without one the upload logs in first. */
  sessionCaptured: boolean
}

const SetSelectionContext = createContext<SetSelectionState | null>(null)

export function SetSelectionProvider({
  sets,
  sessionCaptured,
  children,
}: {
  sets: SelectableSet[]
  sessionCaptured: boolean
  children: ReactNode
}) {
  const search = useNoteSetSearch()
  const sort = useNoteSetSort()
  // Only the sets the search shows count, so a range or "all" never ticks a
  // set the director can't see. Ranges follow the rows' current order.
  const shownIds = sets.map((s) => s.id).filter((setId) => search?.matches(setId) ?? true)
  const ids = sort ? sort.order(shownIds) : shownIds
  const multi = useMultiSelect({ ids })
  return (
    <SetSelectionContext.Provider
      value={{ selected: multi.selected, toggle: multi.toggle, clear: multi.clear, sets, sessionCaptured }}
    >
      <div onKeyDown={multi.onKeyDown}>{children}</div>
    </SetSelectionContext.Provider>
  )
}

/** The ticked ids, or null outside a provider. */
export function useSetSelection(): SetSelectionState | null {
  return useContext(SetSelectionContext)
}

/** The card's tick box; nothing outside a provider. */
export function SelectionCheckbox({ id }: { id: string }) {
  const selection = useSetSelection()
  if (!selection) return null
  return (
    <SelectionCheckboxView
      checked={selection.selected.has(id)}
      onToggle={({ range }) => selection.toggle(id, { range })}
    />
  )
}

/** The statuses "Godkjenn" applies to, like the button on the set's own page. */
function canApprove(status: NoteSetStatus): boolean {
  return status === "missing_voices" || status === "voices_complete"
}

export function SelectionBar() {
  const selection = useSetSelection()
  const bulkBusy = useBulkSyncBusy()
  const [pending, startTransition] = useTransition()
  // The last action started; it shows as running for as long as the transition does.
  const [action, setAction] = useState<SelectionBusy>(null)
  const [error, setError] = useState<string | null>(null)
  if (!selection) return null
  // A ticked set that has since left the page (deleted, merged away) does not count.
  const picked = selection.sets.filter((s) => selection.selected.has(s.id))
  if (picked.length === 0) return null
  const count = picked.length
  const approvable = picked.filter((s) => canApprove(s.status))
  // The sync refuses a set without a title, so leave those out.
  const uploadable = picked.flatMap((s) => {
    const title = s.title?.trim()
    return s.status === "approved" && title ? [{ id: s.id, title }] : []
  })

  const run = (kind: NonNullable<SelectionBusy>, work: () => Promise<void>) => {
    setError(null)
    setAction(kind)
    startTransition(async () => {
      try {
        await work()
      } catch (err) {
        setError(errorMessage(err, "Noe gikk galt"))
      }
    })
  }

  const merge = () => {
    if (!confirm(`Slå sammen ${count} notesett til ett? Sidene samles i settet med flest sider.`)) return
    run("merge", async () => {
      await mergeNoteSets(picked.map((s) => s.id))
      selection.clear()
    })
  }

  // The selection stays, so the member can go straight on to the upload.
  const approve = () =>
    run("approve", async () => {
      const { approved } = await approveNoteSets(approvable.map((s) => s.id))
      const left = approvable.length - approved
      if (left > 0) {
        setError(
          left === 1
            ? "1 notesett kunne ikke godkjennes. Vent til det er ferdig behandlet."
            : `${left} notesett kunne ikke godkjennes. Vent til de er ferdig behandlet.`,
        )
      }
    })

  // The run shows its progress (and asks about missing voices) where
  // "Last opp alle godkjente" sits, near the top of the page.
  const upload = (pages: SyncPages) => {
    void startBulkSync(uploadable, !selection.sessionCaptured, pages)
    selection.clear()
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  return (
    <SelectionBarView
      count={count}
      approvable={approvable.length}
      uploadable={uploadable.length}
      uploadDisabledReason={bulkBusy ? "En opplasting til Styreportalen kjører allerede" : null}
      busy={pending ? action : null}
      error={error}
      onMerge={merge}
      onApprove={approve}
      onUpload={upload}
      onCancel={() => {
        setError(null)
        selection.clear()
      }}
    />
  )
}
