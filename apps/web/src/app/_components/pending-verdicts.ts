"use client"

import { createContext, useContext } from "react"
import { pageVerdict, withPageVerdict, type PageVerdict, type PageVerdictFields } from "@/lib/page-verdict"

/**
 * Verdicts given in the lightbox that the set's page shows before the server
 * has them. Closing the lightbox used to wait for every save and then for a
 * full server render, so the set's page showed the old verdicts for seconds.
 * Now the lightbox hands its verdicts to the set's page on close, the page
 * shows them at once, and each one goes once the server's copy agrees, or
 * when its save failed.
 */
export interface PendingVerdict {
  verdict: PageVerdict | null
  /** The save is done (or failed and was dropped): the next server render has the truth. */
  settled: boolean
}

export type PendingVerdicts = ReadonlyMap<string, PendingVerdict>

/** `pages` with the pending verdicts on them. Returns the same page object when nothing changes. */
export function applyPendingVerdicts<T extends PageVerdictFields & { id: string }>(
  pages: T[],
  pending: PendingVerdicts,
): T[] {
  if (pending.size === 0) return pages
  return pages.map((p) => {
    const entry = pending.get(p.id)
    if (!entry || pageVerdict(p) === entry.verdict) return p
    return withPageVerdict(p, entry.verdict)
  })
}

/**
 * Drop the entries a new server render makes moot: the server agrees, the
 * page is gone, or the save has settled (the render that follows it is the
 * truth). Returns the same map when nothing goes.
 */
export function prunePendingVerdicts(
  pending: PendingVerdicts,
  server: ReadonlyArray<PageVerdictFields & { id: string }>,
): PendingVerdicts {
  if (pending.size === 0) return pending
  const byId = new Map(server.map((p) => [p.id, p]))
  let next: Map<string, PendingVerdict> | null = null
  for (const [id, entry] of pending) {
    const page = byId.get(id)
    if (!page || entry.settled || pageVerdict(page) === entry.verdict) {
      next ??= new Map(pending)
      next.delete(id)
    }
  }
  return next ?? pending
}

/** Add the verdicts a closing lightbox shows, each waiting for its save. */
export function addPendingVerdicts(
  pending: PendingVerdicts,
  verdicts: ReadonlyMap<string, PageVerdict | null>,
): PendingVerdicts {
  if (verdicts.size === 0) return pending
  const next = new Map(pending)
  for (const [id, verdict] of verdicts) next.set(id, { verdict, settled: false })
  return next
}

/**
 * A save ended for `ids`. A failed one drops them (the server kept the old
 * verdict); a saved one marks them settled, to go with the next render.
 */
export function settlePendingVerdicts(
  pending: PendingVerdicts,
  ids: readonly string[],
  failed: boolean,
): PendingVerdicts {
  let next: Map<string, PendingVerdict> | null = null
  for (const id of ids) {
    const entry = pending.get(id)
    if (!entry) continue
    next ??= new Map(pending)
    if (failed) next.delete(id)
    else next.set(id, { ...entry, settled: true })
  }
  return next ?? pending
}

/** The lightbox's handoff on close: the verdicts it shows, and the saves still running. */
export interface VerdictHandoff {
  verdicts: ReadonlyMap<string, PageVerdict | null>
  saves: ReadonlyArray<{ ids: readonly string[]; save: Promise<unknown> }>
}

/** Provided by the set's page; the staging area has none, and its lightbox reloads as before. */
export const PendingVerdictsContext = createContext<((handoff: VerdictHandoff) => void) | null>(null)

export function useVerdictHandoff(): ((handoff: VerdictHandoff) => void) | null {
  return useContext(PendingVerdictsContext)
}
