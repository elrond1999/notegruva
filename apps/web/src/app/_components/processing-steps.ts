import { useEffect, useRef } from "react"

/**
 * Keeps the places that show how far a set has come in step with each other
 * (docs/spec/note-set-status.md, *Processing steps*). The activity pill, the
 * set's page and the two list pages (home and Filer) each ask the server on
 * their own timer, so one could show a step the others reach only an interval
 * later. When a place sees a set at another step than it did before, it says
 * so here, and every other place that shows that set at another step asks the
 * server at once. A place that already agrees asks nothing.
 */

/** The sets a place shows as being processed: set id → `pipeline_status`. A set not in it is not being processed there. */
export type StepView = Readonly<Record<string, string>>

/** One set whose step changed: the new `pipeline_status`, or null once it is no longer processed. */
export interface StepChange {
  id: string
  step: string | null
}

/** What changed between a place's last view and its new one. The first view reports every set in it. */
export function stepChanges(before: StepView | null, after: StepView): StepChange[] {
  const changes: StepChange[] = []
  for (const [id, step] of Object.entries(after)) {
    if (before?.[id] !== step) changes.push({ id, step })
  }
  if (before) {
    for (const id of Object.keys(before)) {
      if (!(id in after)) changes.push({ id, step: null })
    }
  }
  return changes
}

/**
 * Whether a place should ask the server again: it shows a set of `changes` at
 * another step. `covers` says which sets the place shows at all. `asked` holds
 * the disagreements it already asked about, so two places that see a set
 * differently (one leaves it out on purpose) ask once, not again and again.
 */
export function shouldAskAgain(
  own: StepView,
  changes: readonly StepChange[],
  covers: (id: string) => boolean,
  asked: Set<string>,
): boolean {
  let ask = false
  for (const { id, step } of changes) {
    if (!covers(id) || (own[id] ?? null) === step) continue
    const key = `${id}|${own[id] ?? ""}|${step ?? ""}`
    if (asked.has(key)) continue
    asked.add(key)
    ask = true
  }
  return ask
}

/** A key that changes only when the view does, whatever order its entries come in. */
export function stepViewKey(view: StepView | null): string | null {
  if (view === null) return null
  return JSON.stringify(Object.entries(view).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

const STEPS_EVENT = "notegruva:processing-steps"

interface StepsEventDetail {
  source: symbol
  changes: StepChange[]
}

/**
 * Report this place's view, and call `askNow` when another place has seen a
 * set at another step. `view` is null until the place has its first answer
 * from the server. `covers` leaves out sets the place does not show (the
 * default is every set).
 */
export function useProcessingSteps(
  view: StepView | null,
  askNow: () => void,
  covers: (id: string) => boolean = () => true,
): void {
  const source = useRef(Symbol("processing-steps")).current
  const before = useRef<StepView | null>(null)
  const current = useRef<StepView | null>(view)
  current.current = view
  const asked = useRef(new Set<string>())
  const askRef = useRef(askNow)
  askRef.current = askNow
  const coversRef = useRef(covers)
  coversRef.current = covers
  const key = stepViewKey(view)

  useEffect(() => {
    const own = current.current
    if (own === null) return
    const changes = stepChanges(before.current, own)
    before.current = own
    if (changes.length === 0) return
    // The place moved on: what it asked about before may differ again later.
    asked.current.clear()
    window.dispatchEvent(new CustomEvent<StepsEventDetail>(STEPS_EVENT, { detail: { source, changes } }))
  }, [key, source])

  useEffect(() => {
    const onSteps = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      const detail = event.detail as StepsEventDetail
      const own = current.current
      if (detail.source === source || own === null) return
      if (shouldAskAgain(own, detail.changes, coversRef.current, asked.current)) askRef.current()
    }
    window.addEventListener(STEPS_EVENT, onSteps)
    return () => window.removeEventListener(STEPS_EVENT, onSteps)
  }, [source])
}
