import { describe, expect, it } from "vitest"
import { FILTER_STORAGE_KEY, SEARCH_STORAGE_KEY, loadSavedFilter, loadSavedQuery, saveFilter, saveQuery } from "./search-memory"

function memoryStore() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  }
}

const blocked = {
  getItem: (): string | null => {
    throw new Error("SecurityError")
  },
  setItem: () => {
    throw new Error("SecurityError")
  },
  removeItem: () => {
    throw new Error("SecurityError")
  },
}

describe("search memory", () => {
  it("gives back the query saved in this tab", () => {
    const store = memoryStore()
    saveQuery(store, "home alone")
    expect(loadSavedQuery(store)).toBe("home alone")
  })

  it("forgets the query when the box is emptied", () => {
    const store = memoryStore()
    saveQuery(store, "home")
    saveQuery(store, "  ")
    expect(store.map.has(SEARCH_STORAGE_KEY)).toBe(false)
    expect(loadSavedQuery(store)).toBe("")
  })

  it("treats blocked or missing storage as empty", () => {
    expect(loadSavedQuery(blocked)).toBe("")
    expect(() => saveQuery(blocked, "home")).not.toThrow()
    expect(loadSavedQuery(null)).toBe("")
  })
})

describe("saved filter", () => {
  it("keeps a picked filter and clears it on all", () => {
    const store = memoryStore()
    saveFilter(store, "review")
    expect(store.map.get(FILTER_STORAGE_KEY)).toBe("review")
    expect(loadSavedFilter(store)).toBe("review")
    saveFilter(store, "all")
    expect(loadSavedFilter(store)).toBeNull()
  })

  it("treats blocked storage as nothing saved", () => {
    expect(loadSavedFilter(blocked)).toBeNull()
    expect(() => saveFilter(blocked, "review")).not.toThrow()
  })
})
