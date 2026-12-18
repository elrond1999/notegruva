/**
 * The check before a Styreportalen upload (docs/spec.md, *Synchronization* →
 * *The stored check*).
 *
 * `checkBeforeSync` is the check itself: what the upload would send, which
 * voices the band's portal lacks, and which existing entries a first upload
 * could go into. It never runs over a director's request: a bulk upload
 * stores it for the org (bulk-sync.ts), one set stores it on the set.
 *
 * A single set's check is stored on the set (`startSyncCheck`): the
 * machine that runs the sync queue takes it (check-queue.ts; on Fly the
 * `sync` machine, never `web`) and writes what it found to
 * `note_sets.external_sync_check`. Nothing to choose: the upload is queued at
 * once. Else the check waits as `confirm` until the director answers, on the
 * set's page or in the header's activity pill, so leaving the page loses
 * nothing.
 */
import { cleanCreditNames } from "@notegruva/core/credit-names"
import { randomUUID } from "node:crypto"
import { and, eq, isNotNull, sql } from "drizzle-orm"
import type { AssignedInstrument } from "@/app/_components/types"
import { checkOutcome, type SyncCheck } from "@/app/_components/sync-check-model"
import type {
  ProposedVoice as ClientVoice,
  SetMatch as ClientMatch,
  SyncChanges as ClientChanges,
} from "@/app/_components/external-sync"
import { db } from "@/db/index"
import { noteSets } from "@/db/schema"
import { logger } from "@/lib/log"
import { recordExternalVoices } from "@/lib/metrics/external"
import { readVoiceNames } from "@/lib/voice-names"
import { portalSink } from "./browser-sink"
import { ExternalIngestError } from "./errors"
import { loadIngestFiles } from "./ingest-files"
import { acquire, JOB_BROWSER } from "./mutex"
import { planEntryMatches } from "./styreportalen/entry-match"
import type { ArchiveEntry, MatchSet } from "./styreportalen/entry-match"
import {
  choosePages,
  diffNotefils,
  planNotefils,
  readExternalParts,
  summarizeChanges,
  type SyncChanges,
} from "./styreportalen/notefil-plan"
import { instrumentsOf, nameChanges, proposeMissingVoices } from "./styreportalen/voice-plan"
import { kickSyncQueue, queueSyncs } from "./sync-queue"
import type { SyncPages } from "./types"

const log = logger("external-voices")

type NoteSetRow = typeof noteSets.$inferSelect

export type PortalCheck =
  | {
      state: "ok"
      missing: ReturnType<typeof proposeMissingVoices>
      /** Only for a single set: what its sync would send. */
      changes: SyncChanges | undefined
      matches: ReturnType<typeof planEntryMatches>
    }
  /** No stored login, or it no longer works. */
  | { state: "expired" }
  | { state: "failed"; message: string }

/**
 * Check `sets` against the portal. `orgId` is the org whose stored login
 * reads it. Reads the portal with a headless browser (~10 to 20 s) and never
 * asks anyone to log in. With nothing to send and no first upload it skips
 * the portal. It queues behind another browser task on this machine.
 */
export async function checkBeforeSync(input: {
  orgId: string
  sets: NoteSetRow[]
  pages: SyncPages
}): Promise<PortalCheck> {
  const { orgId, sets: rows, pages } = input
  const noteSetIds = rows.map((r) => r.id)
  // `changes` is only for one set (the bulk upload does not show it).
  const single = rows.length === 1

  const instruments: AssignedInstrument[] = []
  let changes: SyncChanges | undefined
  const sets: MatchSet[] = []
  for (const noteSet of rows) {
    sets.push({
      noteSetId: noteSet.id,
      title: noteSet.title ?? "",
      arranger: cleanCreditNames(noteSet.arranger ?? []),
      externalId: noteSet.externalId,
    })
    const parts = noteSet.externalId ? readExternalParts(noteSet.externalParts) : []
    const { send, held, trimmed } = choosePages(
      planNotefils(
        await loadIngestFiles(noteSet.id, noteSet.storageMode),
        readVoiceNames(noteSet.voiceNames),
      ),
      pages,
      parts,
    )
    const planned = diffNotefils(send, parts)
    if (single) changes = summarizeChanges(planned, held, trimmed, parts)
    // Voices of unchanged parts are in the portal already: only the parts this
    // sync sends can lack one.
    instruments.push(
      ...instrumentsOf(planned.filter((p) => p.change !== "unchanged").flatMap((p) => p.plan.files)),
    )
  }
  // A first upload looks for an entry to add to; that needs the portal's
  // list even when no voice is missing.
  const firstUploads = sets.filter((s) => !s.externalId)
  if (instruments.length === 0 && firstUploads.length === 0) {
    return { state: "ok", missing: [], changes, matches: [] }
  }
  const synced =
    firstUploads.length > 0 ? await syncedEntries([...new Set(rows.map((r) => r.orgId))]) : []

  // The sync queue's browser: the drain runs one job at a time, and outside
  // it (dev, tests) this still keeps a check from running beside an upload.
  const handle = await acquire(JOB_BROWSER)

  // Cost telemetry: the portal read is the part that runs a browser.
  const readStart = performance.now()
  let recorded = false
  const recordRead = (success: boolean, error?: string) => {
    if (recorded) return
    recorded = true
    recordExternalVoices({
      noteSetIds,
      portal: "styreportalen",
      durationMs: performance.now() - readStart,
      success,
      error,
    })
  }
  try {
    const read = await portalSink(orgId).readPortal(
      { voices: instruments.length > 0, archive: firstUploads.length > 0 },
      { noteSetIds },
    )
    recordRead(read.state === "ok", read.state === "ok" ? undefined : read.state)
    if (read.state !== "ok") return { state: "expired" }
    if (read.voicesIncomplete) {
      // A paged list would make us propose duplicates. Offer nothing; the
      // sync then skips the voices it can't find and says so.
      log.warn(read.voicesIncomplete, { noteSetIds })
    }
    const missing = read.voices ? proposeMissingVoices(instruments, read.voices) : []

    // A synced set whose entry is gone from a list we read in full is not
    // offered. Nothing is added to an entry without asking either way.
    const archive = read.archive
    const listed = new Set(archive?.entries.map((e) => e.externalId))
    const entries = [
      ...(archive?.complete ? synced.filter((e) => listed.has(e.externalId)) : synced),
      ...(archive?.entries ?? []),
    ]
    if (archive && !archive.complete) {
      log.warn("Notearkiv list not read in full", { read: archive.entries.length })
    }
    const matches = planEntryMatches(sets, entries)
    // Show the parts by the band's own voice names, in its list's order.
    const named = changes && read.voices ? nameChanges(changes, read.voices, missing, instruments) : changes
    return { state: "ok", missing, changes: named, matches }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error"
    // The check runs before every sync, so a portal UI change usually
    // shows up here first. `debug` names the stored bundle.
    log.error("could not read Styreportalen before a sync", err, {
      noteSetIds,
      ...(err instanceof ExternalIngestError ? err.debug : {}),
    })
    recordRead(false, message)
    return { state: "failed", message }
  } finally {
    handle.release()
  }
}

/** Entries Notegruva made for the orgs' other synced sets. */
async function syncedEntries(orgIds: string[]): Promise<ArchiveEntry[]> {
  const rows = await Promise.all(
    orgIds.map((orgId) =>
      db
        .select({
          id: noteSets.id,
          title: noteSets.title,
          arranger: noteSets.arranger,
          externalId: noteSets.externalId,
        })
        .from(noteSets)
        .where(and(eq(noteSets.orgId, orgId), isNotNull(noteSets.externalId))),
    ),
  )
  return rows.flat().flatMap((r) =>
    r.externalId && r.title
      ? [
          {
            externalId: r.externalId,
            title: r.title,
            arranger: r.arranger?.[0] ?? null,
            archiveNumber: null,
            fileCount: null,
            noteSetId: r.id,
          },
        ]
      : [],
  )
}

/**
 * Store a check of one set and return at once; the machine that runs the
 * sync queue takes it (check-queue.ts). A check already open on the set is
 * replaced (its run can no longer write). False when the set is queued or
 * uploading.
 */
export async function startSyncCheck(
  orgId: string,
  noteSetId: string,
  pages: SyncPages,
): Promise<boolean> {
  const check: SyncCheck = {
    state: "checking",
    id: randomUUID(),
    startedAt: new Date().toISOString(),
    pages,
  }
  const rows = await db
    .update(noteSets)
    .set({ externalSyncCheck: check })
    .where(
      and(
        eq(noteSets.id, noteSetId),
        eq(noteSets.orgId, orgId),
        sql`${noteSets.externalIngestStatus} NOT IN ('queued', 'running')`,
      ),
    )
    .returning({ id: noteSets.id })
  if (rows.length === 0) return false
  // On Fly this wakes the sync machine; in dev the check runs in this
  // process. If no machine takes it, it reads as failed once it is lost
  // (`readSyncCheck`).
  kickSyncQueue({ force: true })
  return true
}

/** Only this run's check, and only while it is still checking. */
function ownedCheck(noteSetId: string, checkId: string) {
  return and(
    eq(noteSets.id, noteSetId),
    sql`${noteSets.externalSyncCheck}->>'id' = ${checkId}`,
    sql`${noteSets.externalSyncCheck}->>'state' = 'checking'`,
  )
}

/** Run a stored check to its end. Exported for the tests. */
export async function runSyncCheck(
  orgId: string,
  noteSetId: string,
  check: SyncCheck,
): Promise<void> {
  const base = { id: check.id, startedAt: check.startedAt, pages: check.pages }
  const end = async (next: SyncCheck | null): Promise<boolean> => {
    const rows = await db
      .update(noteSets)
      .set({ externalSyncCheck: next })
      .where(ownedCheck(noteSetId, check.id))
      .returning({ id: noteSets.id })
    return rows.length > 0
  }
  const fail = (code: string, message: string) =>
    end({ ...base, state: "failed", endedAt: new Date().toISOString(), error: { code, message } })

  try {
    const noteSet = await db.query.noteSets.findFirst({
      where: and(eq(noteSets.id, noteSetId), eq(noteSets.orgId, orgId)),
    })
    if (!noteSet) return
    const result = await checkBeforeSync({ orgId, sets: [noteSet], pages: check.pages })
    if (result.state === "expired") {
      await fail("SESSION_EXPIRED", "Styreportalen-pålogging mangler eller er utløpt")
      return
    }
    if (result.state !== "ok" || !result.changes) {
      await fail(
        "VOICE_CHECK_FAILED",
        `Kunne ikke lese Styreportalen: ${result.state === "failed" ? result.message : "mangler endringer i svaret"}`,
      )
      return
    }
    // Stored as JSON and read by the pages, which name these shapes themselves.
    const outcome = checkOutcome(
      {
        voices: result.missing as ClientVoice[],
        changes: result.changes as ClientChanges,
        match: (result.matches.find((m) => m.noteSetId === noteSetId) ?? null) as ClientMatch | null,
      },
      noteSet.externalUrl !== null,
    )
    switch (outcome.kind) {
      case "nothing-approved":
        await fail("NOTHING_APPROVED", outcome.message)
        return
      case "unchanged": {
        // The archive already holds every part this set would send, so it is
        // in step with the set's current pages: stamp the sync time as an
        // upload would. Without it, pages added since the last upload (all of
        // them duplicates, say) keep the set at "Godkjent" for good, and no
        // click can make it "Publisert".
        const now = new Date()
        const rows = await db
          .update(noteSets)
          .set({
            externalSyncCheck: { ...base, state: "unchanged", endedAt: now.toISOString() },
            externalIngestedAt: now,
            updatedAt: now,
          })
          .where(and(ownedCheck(noteSetId, check.id), eq(noteSets.externalIngestStatus, "done")))
          .returning({ id: noteSets.id })
        // A set whose last sync did not finish keeps its status: end the
        // check only.
        if (rows.length === 0) await end({ ...base, state: "unchanged", endedAt: now.toISOString() })
        return
      }
      case "confirm":
        await end({
          ...base,
          state: "confirm",
          voices: outcome.voices,
          changes: outcome.changes,
          match: outcome.match,
        })
        return
      case "queue": {
        // Nothing to choose. Give the check up first, so a cancel that came
        // in meanwhile wins over the upload.
        if (!(await end(null))) return
        const queued = await queueSyncs(orgId, [
          {
            noteSetId,
            request: { createVoices: [], targetExternalId: null, sameAs: null, pages: check.pages },
          },
        ])
        if (queued.length > 0) kickSyncQueue({ force: true })
        return
      }
    }
  } catch (err) {
    log.error("stored sync check failed", err, { noteSetId })
    await fail("UNKNOWN", err instanceof Error ? err.message : "Ukjent feil").catch(() => {})
  }
}
