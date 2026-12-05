/**
 * The home page's search query, kept for this browser tab (sessionStorage),
 * so it is still there when the director comes back from a set's page, by
 * the browser's back button or by the "← Notesett" link. A new tab starts
 * empty. Storage that is blocked or missing is treated as empty.
 */

export const SEARCH_STORAGE_KEY = "notegruva.home-search"

type QueryStore = Pick<Storage, "getItem" | "setItem" | "removeItem">

/** The query saved in this tab, or "" when there is none. */
export function loadSavedQuery(store: QueryStore | null): string {
  try {
    return store?.getItem(SEARCH_STORAGE_KEY) ?? ""
  } catch {
    return ""
  }
}

/** Save the query; an empty one (or only spaces) clears the saved one. */
export function saveQuery(store: QueryStore | null, query: string): void {
  try {
    if (query.trim()) store?.setItem(SEARCH_STORAGE_KEY, query)
    else store?.removeItem(SEARCH_STORAGE_KEY)
  } catch {
    // Storage blocked: the query lasts until the page is left.
  }
}

/** This tab's sessionStorage, or null where it cannot be reached. */
export function tabStorage(): QueryStore | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage
  } catch {
    return null
  }
}

/** The filter chip picked on the home page (status-filter.ts), kept for this tab like the query. */
export const FILTER_STORAGE_KEY = "notegruva.home-filter"

/** The filter saved in this tab, as stored, or null. */
export function loadSavedFilter(store: QueryStore | null): string | null {
  try {
    return store?.getItem(FILTER_STORAGE_KEY) ?? null
  } catch {
    return null
  }
}

/** Save the filter; "all" clears the saved one. */
export function saveFilter(store: QueryStore | null, filter: string): void {
  try {
    if (filter !== "all") store?.setItem(FILTER_STORAGE_KEY, filter)
    else store?.removeItem(FILTER_STORAGE_KEY)
  } catch {
    // Storage blocked: the filter lasts until the page is left.
  }
}
