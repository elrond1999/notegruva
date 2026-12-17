import { describe, it, expect } from "vitest"
import {
  applySaves,
  dismissError,
  emptySaves,
  failureOf,
  finishSave,
  pruneSaved,
  runningCount,
  savingText,
  startSave,
} from "./background-saves"

type Data = { voices: string[] }
const add = (name: string) => (d: Data) => ({ voices: [...d.voices, name] })
const server: Data = { voices: ["Trumpet 1"] }

describe("background saves", () => {
  it("shows a change at once and counts it while it saves", () => {
    const { state } = startSave(emptySaves<Data>(), "Kunne ikke lagre.", add("Trumpet 2"))
    expect(applySaves(server, state.saves)).toEqual({ voices: ["Trumpet 1", "Trumpet 2"] })
    expect(runningCount(state)).toBe(1)
    expect(savingText(runningCount(state))).toBe("Lagrer …")
  })

  it("applies changes in the order they were made", () => {
    let s = startSave(emptySaves<Data>(), "x", add("A")).state
    s = startSave(s, "x", add("B")).state
    expect(applySaves(server, s.saves).voices).toEqual(["Trumpet 1", "A", "B"])
    expect(savingText(runningCount(s))).toBe("Lagrer 2 endringer …")
  })

  it("keeps a saved change until the next server render, then lets it go", () => {
    const started = startSave(emptySaves<Data>(), "x", add("A"))
    const saved = finishSave(started.state, started.id, null)
    expect(runningCount(saved)).toBe(0)
    expect(applySaves(server, saved.saves).voices).toContain("A")
    expect(pruneSaved(saved).saves).toHaveLength(0)
  })

  it("does not let go of a change still on its way when a render comes", () => {
    const { state } = startSave(emptySaves<Data>(), "x", add("A"))
    expect(pruneSaved(state)).toBe(state)
  })

  it("undoes a failed change and says what did not get saved", () => {
    const first = startSave(emptySaves<Data>(), "Kunne ikke flytte siden.", add("A"))
    const second = startSave(first.state, "x", add("B"))
    const failed = finishSave(second.state, first.id, "")
    expect(applySaves(server, failed.saves).voices).toEqual(["Trumpet 1", "B"])
    expect(failed.error).toBe("Kunne ikke flytte siden.")
    expect(dismissError(failed).error).toBeNull()
  })

  it("uses the server's own error text when it gives one", () => {
    const { state, id } = startSave(emptySaves<Data>(), "Kunne ikke lagre.")
    expect(finishSave(state, id, "Skriv et navn på stemmen.").error).toBe("Skriv et navn på stemmen.")
  })

  it("reads failure from a thrown-free answer", () => {
    expect(failureOf(undefined)).toBeNull()
    expect(failureOf({ ok: true })).toBeNull()
    expect(failureOf({ ok: false, error: "Navnet mangler" })).toBe("Navnet mangler")
    expect(failureOf({ error: "Feil" })).toBe("Feil")
    expect(failureOf({ error: true })).toBe("")
  })

  it("says nothing when nothing is on its way", () => {
    expect(savingText(0)).toBeNull()
  })
})
