/**
 * Small changes on a set's page save in the background (docs/use-cases.md,
 * *Guiding principle: never stop the work*; docs/spec/processing-pipeline.md,
 * *Fast requests on the web machine*). Each change is shown at once as a
 * patch over the page's data, and its save runs behind it. This is the pure
 * model: what is on its way, what the page shows meanwhile, and when a patch
 * can go. `use-background-saves.ts` runs the saves.
 */

/** Changes the page's data the way the save will, so it shows at once. */
export type SavePatch<T> = (data: T) => T

export interface BackgroundSave<T> {
  id: number
  /** What failed, in the member's words: "Kunne ikke flytte siden." */
  failText: string
  patch?: SavePatch<T>
  /** `saved`: the server has it; the patch stays until a render shows it. */
  state: "running" | "saved"
}

export interface SavesState<T> {
  saves: readonly BackgroundSave<T>[]
  /** The last failure, until the member closes it or the next one starts. */
  error: string | null
  nextId: number
}

export function emptySaves<T>(): SavesState<T> {
  return { saves: [], error: null, nextId: 1 }
}

/** A save starts: its patch shows from now on. */
export function startSave<T>(
  state: SavesState<T>,
  failText: string,
  patch?: SavePatch<T>,
  /** Given by a caller that must know the id before React runs the update. */
  givenId?: number,
): { state: SavesState<T>; id: number } {
  const id = givenId ?? state.nextId
  return {
    id,
    state: { ...state, nextId: Math.max(state.nextId, id + 1), saves: [...state.saves, { id, failText, patch, state: "running" }] },
  }
}

/**
 * A save ended. A failed one goes at once, so the page is back to how it was
 * before that change, and says what did not get saved. A saved one stays
 * until the next server render (`pruneSaved`), so the page does not flick
 * back to the old data in between.
 */
export function finishSave<T>(state: SavesState<T>, id: number, failure: string | null): SavesState<T> {
  const save = state.saves.find((s) => s.id === id)
  if (!save) return state
  if (failure !== null) {
    return { ...state, saves: state.saves.filter((s) => s.id !== id), error: failure || save.failText }
  }
  return { ...state, saves: state.saves.map((s) => (s.id === id ? { ...s, state: "saved" } : s)) }
}

/** A new server render came: the saves it already holds are shown by it. */
export function pruneSaved<T>(state: SavesState<T>): SavesState<T> {
  if (!state.saves.some((s) => s.state === "saved")) return state
  return { ...state, saves: state.saves.filter((s) => s.state === "running") }
}

export function dismissError<T>(state: SavesState<T>): SavesState<T> {
  return state.error === null ? state : { ...state, error: null }
}

/** Saves still on their way, for the "Lagrer …" indicator. */
export function runningCount<T>(state: SavesState<T>): number {
  return state.saves.filter((s) => s.state === "running").length
}

/** The page's data with every change not yet in a server render, in the order they were made. */
export function applySaves<T>(data: T, saves: readonly BackgroundSave<T>[]): T {
  let out = data
  for (const save of saves) if (save.patch) out = save.patch(out)
  return out
}

/** "Lagrer …", or "Lagrer 3 endringer …"; null when nothing is on its way. */
export function savingText(running: number): string | null {
  if (running <= 0) return null
  return running === 1 ? "Lagrer …" : `Lagrer ${running} endringer …`
}

/**
 * What a server action's answer says about failure: a thrown error, or an
 * answer carrying `error` (`{ error }`, `{ ok: false, error }`). Null when it
 * saved. An empty string means "failed, use the save's own text".
 */
export function failureOf(result: unknown): string | null {
  if (result && typeof result === "object" && "error" in result) {
    const error = (result as { error: unknown }).error
    if (typeof error === "string") return error
    if (error) return ""
  }
  return null
}
