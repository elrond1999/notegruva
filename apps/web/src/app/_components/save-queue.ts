import { errorMessage } from "@/lib/error-message"
import { isNoAnswerError, isRedirectAnswer } from "@/lib/no-answer-error"

/**
 * The app's one queue of small changes (docs/use-cases.md, *Guiding principle:
 * never stop the work*; docs/spec/processing-pipeline.md, *Fast requests on
 * the web machine*). A change shows at once as a patch over the page's data,
 * and its save runs behind it. The queue belongs to the tab and not to a page,
 * so a save goes on, and can say that it failed, after the member has moved
 * to another set.
 *
 * Saves run one at a time, in the order they were made. One that gets no
 * answer (a deploy, a lost network) is sent again and holds the ones behind
 * it, so the order is kept. That is why every action sent through here must
 * be safe to run twice: the first try may have been stored with only its
 * answer lost.
 *
 * This is the model, with no React in it. `use-save-queue.ts` holds the tab's
 * one queue and its hooks.
 */

/** Changes a view's data the way the save will, so it shows at once. */
export type SavePatch<T> = (data: T) => T

/** What a save is about, for an error shown on another page. */
export interface SaveSubject {
  label: string
  href: string
}

export interface SaveRequest<T, R> {
  /** Said when the save fails and the server gave no words of its own. Null:
   *  the save fails quietly, or the caller says it itself. */
  failText: string | null
  /** The change as the page should show it now. */
  patch?: SavePatch<T>
  /** Already shown by the lightbox it was made in (a verdict): the page behind
   *  takes the patch, and its refresh, when the lightbox lets go (`hold`). */
  quiet?: boolean
  /** The save. Must be safe to run twice. */
  run: () => Promise<R>
  /** After the server has it, with its answer (a link to where pages went). */
  onSaved?: (result: R) => void
  /** After a failure, for what the patch does not cover. Return true when the
   *  caller has shown the message, so the queue does not show it as well. */
  onFailed?: (message: string) => boolean | void
}

type Outcome = { failure: null; saved: () => void } | { failure: string }

interface QueuedSave {
  id: number
  view: string
  about: SaveSubject | null
  failText: string | null
  patch?: (data: never) => unknown
  /** Quiet, and its lightbox is still open. */
  held: boolean
  /** `saved`: the server has it; the patch stays until a render shows it. */
  state: "waiting" | "running" | "retrying" | "saved"
  attempt: () => Promise<Outcome>
  onFailed?: (message: string) => boolean | void
}

export interface SaveError {
  text: string
  view: string
  about: SaveSubject | null
}

/** What the indicator shows. */
export interface SaveStatus {
  /** Saves on their way. */
  running: number
  /** The first of them got no answer and is being sent again. */
  retrying: boolean
  /** The last failure, until the member closes it or makes a new change. */
  error: SaveError | null
}

/** What a page on screen needs to know. */
export interface ViewState<T> {
  /** Every change the page shows and its server data may lack, in the order made. */
  patches: readonly SavePatch<T>[]
  /** Its saves are in: time to read the page from the server again. */
  needsRefresh: boolean
}

export const NOTHING_SAVING: SaveStatus = { running: 0, retrying: false, error: null }
const NOTHING_TO_SHOW: ViewState<never> = { patches: [], needsRefresh: false }

/** How long to wait before each new try; the last one repeats. */
export const RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 15_000]

/** With no answer for this long, the save is given up and undone. */
export const GIVE_UP_MS = 2 * 60_000

/** Pages the member has left whose saved changes are still kept for them. */
const LEFT_VIEWS_KEPT = 10

export interface SaveQueueDeps {
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

export type SaveQueue = ReturnType<typeof createSaveQueue>

export function createSaveQueue(deps: SaveQueueDeps = {}) {
  const sleep = deps.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const now = deps.now ?? Date.now

  let saves: readonly QueuedSave[] = []
  let error: SaveError | null = null
  let nextId = 1
  let draining = false
  /** When the server went quiet, over every save since: the saves behind one
   *  that was given up do not each wait two minutes more. */
  let quietSince: number | null = null

  const listeners = new Set<() => void>()
  const waiters: Array<() => void> = []
  /** Views on screen, and how many of each (React's double mount in dev). */
  const onScreen = new Map<string, number>()
  /** The server data each view showed last. New data prunes what it holds. */
  const rendered = new Map<string, unknown>()
  /** Views left with saved changes, oldest first. */
  const left = new Set<string>()
  const holds = new Map<string, number>()

  let status: SaveStatus = NOTHING_SAVING
  const views = new Map<string, ViewState<never>>()

  function changed(): void {
    const running = saves.filter((s) => s.state !== "saved").length
    const retrying = saves.some((s) => s.state === "retrying")
    if (running !== status.running || retrying !== status.retrying || error !== status.error) {
      status = { running, retrying, error }
    }
    for (const listener of [...listeners]) listener()
  }

  function setState(id: number, state: QueuedSave["state"]): void {
    saves = saves.map((s) => (s.id === id ? { ...s, state } : s))
    changed()
  }

  function fail(save: QueuedSave, message: string): void {
    saves = saves.filter((s) => s.id !== save.id)
    const shown = save.onFailed?.(message) === true
    if (!shown && save.failText !== null) error = { text: message, view: save.view, about: save.about }
    changed()
  }

  async function runOne(save: QueuedSave): Promise<void> {
    setState(save.id, "running")
    for (let tries = 0; ; tries++) {
      try {
        const outcome = await save.attempt()
        quietSince = null
        if (outcome.failure !== null) return fail(save, outcome.failure || (save.failText ?? ""))
        setState(save.id, "saved")
        return outcome.saved()
      } catch (err) {
        // The set is gone and Next is on its way to another page.
        if (isRedirectAnswer(err)) return setState(save.id, "saved")
        if (!isNoAnswerError(err)) {
          quietSince = null
          return fail(save, errorMessage(err, save.failText ?? ""))
        }
        quietSince ??= now()
        const delay = RETRY_DELAYS_MS[Math.min(tries, RETRY_DELAYS_MS.length - 1)]
        // The browser's own words ("Failed to fetch") say nothing to a member.
        if (now() + delay - quietSince > GIVE_UP_MS) return fail(save, save.failText ?? "")
        setState(save.id, "retrying")
        await sleep(delay)
      }
    }
  }

  async function drain(): Promise<void> {
    if (draining) return
    draining = true
    for (;;) {
      const next = saves.find((s) => s.state === "waiting")
      if (!next) break
      await runOne(next)
    }
    draining = false
    quietSince = null
    for (const done of waiters.splice(0)) done()
  }

  function prune(view: string): boolean {
    const kept = saves.filter((s) => s.view !== view || s.state !== "saved")
    if (kept.length === saves.length) return false
    saves = kept
    return true
  }

  function forget(view: string): void {
    left.delete(view)
    rendered.delete(view)
    views.delete(view)
    holds.delete(view)
  }

  /** Back in the browser shows a page as it was, so its changes are kept to
   *  lay over it. Not for every set of a long day, though. */
  function keepLeft(view: string): void {
    left.add(view)
    for (const old of left) {
      if (left.size <= LEFT_VIEWS_KEPT) break
      if (saves.some((s) => s.view === old && s.state !== "saved")) continue
      prune(old)
      forget(old)
    }
  }

  function add<T, R>(view: string, about: SaveSubject | null, request: SaveRequest<T, R>): void {
    const save: QueuedSave = {
      id: nextId++,
      view,
      about,
      failText: request.failText,
      patch: request.patch,
      held: request.quiet === true && holds.has(view),
      state: "waiting",
      onFailed: request.onFailed,
      attempt: async () => {
        const result = await request.run()
        const failure = failureOf(result)
        return failure === null ? { failure, saved: () => request.onSaved?.(result) } : { failure }
      },
    }
    saves = [...saves, save]
    if (!onScreen.has(view)) keepLeft(view)
    error = null
    changed()
    void drain()
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    add,

    status: (): SaveStatus => status,

    /** The same object until something in it changes, so a page re-renders only then. */
    viewState<T>(view: string): ViewState<T> {
      const shown = saves.filter((s) => s.view === view && !s.held)
      const patches = shown.flatMap((s) => (s.patch ? [s.patch] : []))
      const needsRefresh = shown.length > 0 && shown.every((s) => s.state === "saved")
      const before = views.get(view) ?? NOTHING_TO_SHOW
      const same =
        before.needsRefresh === needsRefresh &&
        before.patches.length === patches.length &&
        before.patches.every((p, i) => p === patches[i])
      const state = same ? before : { patches: patches as SavePatch<never>[], needsRefresh }
      if (!same) views.set(view, state)
      // `view` names one kind of data (`set:<id>`, `staging`), and only the
      // hook for that kind adds its patches and reads them back.
      return state as unknown as ViewState<T>
    },

    /** A page shows `view` with `data` from the server. Data not seen before
     *  is a new render, which takes over every change saved before it. */
    show(view: string, data: unknown): void {
      if (rendered.has(view) && rendered.get(view) === data) return
      rendered.set(view, data)
      if (prune(view)) changed()
    },

    enter(view: string): () => void {
      onScreen.set(view, (onScreen.get(view) ?? 0) + 1)
      left.delete(view)
      return () => {
        const count = (onScreen.get(view) ?? 1) - 1
        if (count > 0) {
          onScreen.set(view, count)
          return
        }
        onScreen.delete(view)
        if (saves.some((s) => s.view === view)) keepLeft(view)
        else forget(view)
      }
    },

    /** A lightbox over `view` is open: the quiet saves made in it wait until
     *  it closes. Those of the lightbox before it are the page's already. */
    hold(view: string): () => void {
      holds.set(view, (holds.get(view) ?? 0) + 1)
      let released = false
      return () => {
        if (released) return
        released = true
        const count = (holds.get(view) ?? 1) - 1
        if (count > 0) {
          holds.set(view, count)
          return
        }
        holds.delete(view)
        if (!saves.some((s) => s.view === view && s.held)) return
        saves = saves.map((s) => (s.view === view && s.held ? { ...s, held: false } : s))
        changed()
      }
    },

    dismissError(): void {
      if (error === null) return
      error = null
      changed()
    },

    /** Resolves when nothing is on its way, for a step that needs it all saved
     *  (a new analysis, an upload). */
    settled(): Promise<void> {
      if (!draining) return Promise.resolve()
      return new Promise((resolve) => waiters.push(resolve))
    },

    /** A save is with the server now, or is being tried again. */
    inFlight: (): boolean => draining,
  }
}

/** The page's data with every change it shows, in the order they were made. */
export function applyPatches<T>(data: T, patches: readonly SavePatch<T>[]): T {
  return patches.reduce((out, patch) => patch(out), data)
}

/** "Lagrer …", or "Lagrer 3 endringer …"; null when nothing is on its way. */
export function savingText({ running, retrying }: Pick<SaveStatus, "running" | "retrying">): string | null {
  if (running <= 0) return null
  if (retrying) return "Prøver igjen …"
  return running === 1 ? "Lagrer …" : `Lagrer ${running} endringer …`
}

/**
 * What a server action's answer says about failure: an answer carrying
 * `error` (`{ error }`, `{ ok: false, error }`). Null when it saved. An empty
 * string means "failed, use the save's own text".
 */
export function failureOf(result: unknown): string | null {
  if (result && typeof result === "object" && "error" in result) {
    const { error } = result
    if (typeof error === "string") return error
    if (error) return ""
  }
  return null
}
