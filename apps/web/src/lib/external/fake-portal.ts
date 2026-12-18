/**
 * A fake Styreportalen for local runs, so the whole upload path (login, the
 * check before a sync, the queue, progress, the result) can be driven with
 * `pnpm dev` without touching the band's real portal. Enabled with
 * `STYREPORTALEN_FAKE=1`; never in production.
 *
 * It opens no browser. The login accepts any email and password and stores an
 * empty session (so the app's "logged in" state works as usual, and no login
 * is saved in Vault). The check returns no voice list (nothing to create) and
 * an empty archive (a first upload makes a new entry). The upload walks the
 * same steps as `runIngestFlow` with a short pause each, plans with the same
 * `planUpload` (so `not-approved` and `pages-left-out` come out as in a real
 * run), records each part on the set, and returns a fake entry URL.
 *
 * `STYREPORTALEN_FAKE_DELAY_MS` sets the pause per step (default 700).
 */
import { randomUUID } from "node:crypto"
import { logger } from "@/lib/log"
import { IngestAbortedError, SessionExpiredError, checkAborted } from "./errors"
import { loadSession, markSessionValid, saveSession } from "./session-store"
import type { PortalReadResult } from "./browser-sink"
import type {
  ExternalPart,
  IngestOptions,
  IngestPayload,
  IngestResult,
  NoteSetSink,
  SessionStatus,
} from "./types"
import { recordPart, sentPagesOf } from "./styreportalen/notefil-plan"
import { planUpload, saveSyncState } from "./styreportalen/portal-sink"

const PORTAL = "styreportalen"
const FAKE_ORIGIN = "https://fake-styreportalen.invalid"

const log = logger("external-sync")

/** Whether the fake portal stands in for the real one. Never in production. */
export function fakePortalEnabled(): boolean {
  return process.env.STYREPORTALEN_FAKE === "1" && process.env.NODE_ENV !== "production"
}

/** The fake login: any email and password works. Stores an empty session. */
export async function fakeLogin(orgId: string): Promise<void> {
  log.info("fake portal: login accepted", { orgId })
  await saveSession(orgId, PORTAL, { cookies: [], origins: [] })
}

export class FakePortalSink implements NoteSetSink {
  constructor(private readonly orgId: string) {}

  async verifySession(): Promise<SessionStatus> {
    if (!(await loadSession(this.orgId, PORTAL))) return { state: "missing" }
    await markSessionValid(this.orgId, PORTAL)
    return { state: "valid", lastSeenValidAt: new Date() }
  }

  async readPortal(want: { voices: boolean; archive: boolean }): Promise<PortalReadResult> {
    if (!(await loadSession(this.orgId, PORTAL))) return { state: "missing" }
    await pause()
    log.info("fake portal: read", want)
    return {
      state: "ok",
      // No list, as when the real one is paged: no voice is offered for creation.
      voices: null,
      voicesIncomplete: null,
      archive: want.archive ? { entries: [], complete: true } : null,
    }
  }

  async ingest(payload: IngestPayload, opts: IngestOptions): Promise<IngestResult> {
    const { signal } = opts
    const step = async (progress: Parameters<NonNullable<IngestOptions["onProgress"]>>[0]) => {
      checkAborted(signal)
      opts.onProgress?.(progress)
      await pause(signal)
    }

    if (!(await loadSession(this.orgId, PORTAL))) {
      throw new SessionExpiredError("Ingen innlogging til Styreportalen")
    }
    await step({ type: "step", step: "rehydrate" })
    log.info("fake portal: sync", { noteSetId: payload.noteSetId })

    const keys = opts.createVoices ?? []
    for (let i = 0; i < keys.length; i++) {
      await step({ type: "step", step: "create-voices", fileIndex: i + 1, total: keys.length })
    }

    let externalId = payload.externalId
    let parts: ExternalPart[] = [...payload.parts]
    if (externalId && parts.length === 0) {
      await saveSyncState(payload, {
        externalId,
        externalEntryCreated: payload.entryCreated ?? false,
      })
    }

    const { planned, warnings } = planUpload(payload, parts, externalId)
    if (!externalId) {
      await step({ type: "step", step: "create-entry" })
      externalId = `fake-${randomUUID().slice(0, 8)}`
      await saveSyncState(payload, { externalId, externalEntryCreated: true })
    }

    const todo = planned.filter((p) => p.change !== "unchanged")
    for (let i = 0; i < todo.length; i++) {
      const { plan, previous } = todo[i]
      const total = todo.length
      await step({ type: "step", step: "upload", fileIndex: i + 1, total, voice: plan.key })
      await step({ type: "step", step: "assign-voices", fileIndex: i + 1, total })
      if (previous) await step({ type: "step", step: "delete-old", fileIndex: i + 1, total })
      parts = recordPart(parts, {
        key: plan.key,
        label: plan.stemme,
        filename: plan.filename,
        notefilId: `fake-${randomUUID().slice(0, 8)}`,
        fingerprint: plan.fingerprint,
        uploadedAt: new Date().toISOString(),
        pages: plan.files.length,
        sent: sentPagesOf(plan),
      })
      await saveSyncState(payload, { externalParts: parts })
    }

    await step({ type: "step", step: "read-back" })
    return {
      externalId,
      externalUrl: `${FAKE_ORIGIN}/noteset/${externalId}`,
      ingestedAt: new Date(),
      warnings,
    }
  }
}

function pause(signal?: AbortSignal): Promise<void> {
  const ms = Number(process.env.STYREPORTALEN_FAKE_DELAY_MS ?? 700)
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new IngestAbortedError())
    const timer = setTimeout(resolve, Number.isFinite(ms) && ms >= 0 ? ms : 700)
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer)
        reject(new IngestAbortedError())
      },
      { once: true },
    )
  })
}
