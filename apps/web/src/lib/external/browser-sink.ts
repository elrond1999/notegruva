/**
 * BrowserSink — Playwright-driven implementation of `NoteSetSink`. Composes
 * page-object modules under `./styreportalen/` to drive the portal end-to-end.
 * The body of `ingest()` is the steps listed in
 * `docs/specs/third-party-ingest-styreportalen.md#end-to-end-ingest-flow`.
 */
import type { Browser, BrowserContext, Page } from "playwright"
import { logger } from "@/lib/log"
import { launchChromium } from "./launcher"
import { loadSession, markSessionValid, saveSession } from "./session-store"
import { forgetLogin, loadLogin } from "./saved-login"
import {
  ExternalIngestError,
  IngestAbortedError,
  SessionExpiredError,
  UnexpectedRemoteShapeError,
  VoiceListIncompleteError,
  checkAborted,
} from "./errors"
import type {
  IngestOptions,
  IngestPayload,
  IngestProgress,
  IngestResult,
  NoteSetSink,
  SessionStatus,
} from "./types"
import { SyncRecorder } from "./debug-bundle"
import { FakePortalSink, fakePortalEnabled } from "./fake-portal"
import { runIngestFlow } from "./styreportalen/portal-sink"
import { captureStorageState, signInWithPassword } from "./styreportalen/pages/login"
import { ArchivePage } from "./styreportalen/pages/archive"
import type { ArchiveList } from "./styreportalen/pages/archive"
import { VoicesPage } from "./styreportalen/pages/voices"
import type { PortalVoice } from "./styreportalen/voice-plan"

const PORTAL = "styreportalen"
const ROOM_URL = "https://drift.styreportalen.no/room/owFvtNPNcJ53bndQfXRN"

const log = logger("external-sync")

export type PortalReadResult =
  | {
      state: "ok"
      /**
       * The band's voices. Null when not asked for, or when the list looks
       * paged (`voicesIncomplete`): we can't see all of it, so offer to
       * create nothing.
       */
      voices: PortalVoice[] | null
      voicesIncomplete: string | null
      /** The Notearkiv list, when asked for. */
      archive: ArchiveList | null
    }
  | { state: "expired" }
  | { state: "missing" }

export interface BrowserSinkOptions {
  /** The WorkOS org whose stored session (and saved login) to use. */
  orgId: string
  portal?: string
}

/** The sink for Styreportalen: the real portal, or the local fake (`fake-portal.ts`). */
export function portalSink(orgId: string): BrowserSink | FakePortalSink {
  return fakePortalEnabled() ? new FakePortalSink(orgId) : new BrowserSink({ orgId })
}

export class BrowserSink implements NoteSetSink {
  private readonly orgId: string
  private readonly portal: string

  constructor(opts: BrowserSinkOptions) {
    this.orgId = opts.orgId
    this.portal = opts.portal ?? PORTAL
  }

  async verifySession(): Promise<SessionStatus> {
    const session = await loadSession(this.orgId, this.portal)
    if (!session) return { state: "missing" }

    let browser: Browser | null = null
    try {
      browser = await launchChromium()
      const context = await browser.newContext({ storageState: session.storageState })
      const page = await context.newPage()
      const probe = await probeSentinel(page)
      if (probe === "in" || (probe === "out" && (await this.signInAgain(page, context)))) {
        await markSessionValid(this.orgId, this.portal)
        return { state: "valid", lastSeenValidAt: new Date() }
      }
      if (probe === "unknown") {
        log.warn(SENTINEL_UNKNOWN, { portal: this.portal, url: page.url() })
      }
      return { state: "expired" }
    } finally {
      await browser?.close().catch(() => {})
    }
  }

  /**
   * Read what the check before a sync needs, with the stored session: the
   * band's voice list and/or the Notearkiv list of entries. An expired session
   * signs in again with the saved login (`signInAgain`); without one it comes
   * back as `expired` and the client shows the login form first. A failure throws an `ExternalIngestError` whose `debug`
   * names the stored bundle (`debug-bundle.ts`).
   */
  async readPortal(
    want: { voices: boolean; archive: boolean },
    ids: Record<string, unknown> = {},
  ): Promise<PortalReadResult> {
    const session = await loadSession(this.orgId, this.portal)
    if (!session) return { state: "missing" }

    let browser: Browser | null = null
    let page: Page | null = null
    let recorder: SyncRecorder | null = null
    try {
      browser = await launchChromium()
      const context = await browser.newContext({ storageState: session.storageState })
      context.setDefaultTimeout(60_000)
      context.setDefaultNavigationTimeout(60_000)
      recorder = new SyncRecorder(context, "read", { portal: this.portal, ...ids })
      page = await context.newPage()
      recorder.watch(page)
      await recorder.startTrace()

      recorder.setStep("probe")
      const probe = await probeSentinel(page)
      if (probe === "unknown") throw new UnexpectedRemoteShapeError(SENTINEL_UNKNOWN)
      if (probe === "out" && !(await this.signInAgain(page, context, recorder))) {
        return { state: "expired" }
      }
      await markSessionValid(this.orgId, this.portal)

      let voices: PortalVoice[] | null = null
      let voicesIncomplete: string | null = null
      if (want.voices) {
        recorder.setStep("voices")
        const voicesPage = new VoicesPage(page)
        await voicesPage.open()
        try {
          voices = await voicesPage.list()
        } catch (err) {
          if (!(err instanceof VoiceListIncompleteError)) throw err
          voicesIncomplete = err.message
        }
      }

      let archive: ArchiveList | null = null
      if (want.archive) {
        recorder.setStep("archive")
        const archivePage = new ArchivePage(page)
        await archivePage.open()
        archive = await archivePage.list()
      }
      await recorder.discard()
      return { state: "ok", voices, voicesIncomplete, archive }
    } catch (err) {
      const typed =
        err instanceof ExternalIngestError
          ? err
          : new UnexpectedRemoteShapeError(err instanceof Error ? err.message : "Unknown portal error")
      if (typed !== err && err instanceof Error) typed.stack = err.stack
      if (recorder) typed.debug = await recorder.capture(page, err)
      throw typed
    } finally {
      await browser?.close().catch(() => {})
    }
  }

  async ingest(payload: IngestPayload, opts: IngestOptions): Promise<IngestResult> {
    const savedSession = await loadSession(this.orgId, this.portal)

    let browser: Browser | null = null
    let context: BrowserContext | null = null
    let page: Page | null = null
    let recorder: SyncRecorder | null = null
    let succeeded = false
    let aborted = false
    // Closing the page on abort is what actually breaks Playwright out of
    // long `waitFor` calls — the AbortSignal alone isn't observed inside
    // Playwright's APIs.
    const onAbort = () => {
      aborted = true
      page?.close().catch(() => {})
      context?.close().catch(() => {})
      // A stalled run never reaches the `finally` below, so the browser goes here too.
      browser?.close().catch(() => {})
    }
    if (opts.signal) {
      if (opts.signal.aborted) onAbort()
      else opts.signal.addEventListener("abort", onAbort)
    }

    try {
      checkAborted(opts.signal)
      if (!savedSession) throw new SessionExpiredError("Ingen innlogging til Styreportalen")
      // Single browser launch — headed in dev, headless in production. We
      // probe the session in the same browser before the upload.
      browser = await launchChromium()
      context = await browser.newContext({ storageState: savedSession.storageState })
      // The portal is slow and irregular; give every implicit wait
      // (locator clicks, fills, waitFors that don't pass an explicit
      // timeout) a generous default instead of Playwright's 30 s standard.
      context.setDefaultTimeout(60_000)
      context.setDefaultNavigationTimeout(60_000)
      recorder = new SyncRecorder(context, "sync", {
        portal: this.portal,
        noteSetId: payload.noteSetId,
        externalId: payload.externalId,
      })
      const rec = recorder
      const onProgress = (progress: IngestProgress) => {
        rec.onProgress(progress)
        opts.onProgress?.(progress)
      }
      const flowOpts: IngestOptions = { ...opts, onProgress }
      page = await context.newPage()
      recorder.watch(page)
      await recorder.startTrace()
      // Surface URL transitions to the dev terminal so we can tell where
      // the browser actually is when the script appears stuck.
      if (process.env.NODE_ENV !== "production") {
        page.on("framenavigated", (frame) => {
          if (frame === page!.mainFrame()) {
            // eslint-disable-next-line no-console
            console.log(`[external-ingest] navigated → ${frame.url()}`)
          }
        })
      }

      onProgress({ type: "step", step: "rehydrate" })
      const probe = await probeSentinel(page)
      // The lines here and in `signInAgain` say how far a run got when it
      // hangs before its first portal step (2026-11-12: 9 min on `rehydrate`).
      recorder.log.info(`session probe: ${probe}`)
      if (probe === "unknown") throw new UnexpectedRemoteShapeError(SENTINEL_UNKNOWN)

      // No one is at the browser: sign in again with the saved login, or stop
      // and let the director log in (the password form) and re-queue.
      if (probe === "out" && !(await this.signInAgain(page, context, recorder))) {
        throw new SessionExpiredError("Innloggingen til Styreportalen er utløpt")
      }
      await markSessionValid(this.orgId, this.portal)

      const result = await runIngestFlow(page, payload, flowOpts, recorder.log)
      await recorder.discard()

      // Refresh storage state — cookies may have rolled. The upload is done,
      // so a read that hangs or fails keeps the session we had.
      try {
        const refreshed = await captureStorageState(context)
        await saveSession(this.orgId, this.portal, refreshed)
      } catch (err) {
        log.warn("could not refresh the saved portal session", {
          portal: this.portal,
          error: err instanceof Error ? err.message : String(err),
        })
      }

      succeeded = true
      return result
    } catch (err) {
      if (err instanceof IngestAbortedError) throw err
      // The client went away and we closed the page under the flow: whatever
      // broke after that is the abort, not the portal.
      if (aborted) throw new IngestAbortedError()
      let typed: ExternalIngestError
      if (err instanceof ExternalIngestError) {
        typed = err
      } else {
        const message = err instanceof Error ? err.message : "Unknown ingest error"
        const closedMidFlight =
          /Target page, context or browser has been closed|Browser has been closed|page\.close|context closed/i.test(
            message,
          )
        if (closedMidFlight) {
          throw new IngestAbortedError(
            "Nettleseren ble lukket før opplastingen var ferdig",
          )
        }
        typed = new UnexpectedRemoteShapeError(message)
        // Keep the Playwright stack: it names the page object and locator.
        if (err instanceof Error) typed.stack = err.stack
      }
      // An expired login is not a portal change: no bundle for it.
      if (recorder && !(typed instanceof SessionExpiredError)) {
        recorder.log.info(`failed (${typed.code}), storing the debug bundle`)
        opts.onDebugCapture?.()
        typed.debug = await recorder.capture(page, err)
      }
      throw typed
    } finally {
      opts.signal?.removeEventListener("abort", onAbort)
      // In dev (or when HEADED is set), leaving the browser open on error
      // lets the operator inspect what the page actually looks like at the
      // moment of failure. On success, on user-initiated abort, or in
      // production, always tear down.
      const keepOpenOnError = !succeeded && !aborted && shouldKeepOpenOnError()
      if (keepOpenOnError && page && !page.isClosed()) {
        // eslint-disable-next-line no-console
        console.warn(
          `[external-ingest] Error in dev — leaving browser open for inspection at ${page.url()}. Close the window manually when done.`,
        )
      } else {
        await page?.close().catch(() => {})
        await context?.close().catch(() => {})
        await browser?.close().catch(() => {})
      }
    }
  }

  /**
   * Sign in again with the saved login (`saved-login.ts`) on a page whose
   * session is gone, and save the new session. False when no login is saved
   * or the portal rejects it. A rejected login is deleted, so a changed
   * password is not tried again on every sync (the portal may lock the
   * account); the director then logs in with the form. The trace is dropped
   * first and restarted after, so the password is never in a debug bundle.
   */
  private async signInAgain(
    page: Page,
    context: BrowserContext,
    recorder: SyncRecorder | null = null,
  ): Promise<boolean> {
    const login = await loadLogin(this.orgId, this.portal)
    if (!login) return false
    log.info("saved login read, signing in again", { portal: this.portal })
    await recorder?.dropTrace()
    log.info("trace dropped before the sign-in", { portal: this.portal })
    const outcome = await signInWithPassword(page, login.email, login.password)
    if (outcome.kind === "rejected") {
      log.warn("saved portal login rejected, forgetting it", {
        portal: this.portal,
        message: outcome.message,
      })
      await forgetLogin(this.orgId, this.portal)
      await recorder?.startTrace()
      return false
    }
    await saveSession(this.orgId, this.portal, await captureStorageState(context))
    log.info("signed in again with the saved login", { portal: this.portal })
    await recorder?.startTrace()
    return true
  }
}

function shouldKeepOpenOnError(): boolean {
  if (process.env.HEADED === "1") return true
  if (process.env.HEADLESS === "1") return false
  return process.env.NODE_ENV !== "production"
}

/**
 * Hit the room dashboard and probe the DOM for either the logged-in or
 * logged-out marker. The portal does not change URL on login, so this is the
 * only way to tell. See `third-party-ingest-styreportalen.md#session-sentinel`.
 *
 * We don't wait for `networkidle` — the portal's frontend does enough lazy
 * loading and stray fetches that "idle" rarely happens cleanly. Instead we
 * race the two markers directly: whichever appears first is our answer, and
 * Playwright's `waitFor` polls the DOM regardless of network state.
 */
async function probeSentinel(page: Page): Promise<"in" | "out" | "unknown"> {
  await page.goto(ROOM_URL, { waitUntil: "domcontentloaded" })

  const loggedIn = page.getByRole("button", { name: "Moduler" })
  const loggedOut = page.getByPlaceholder("E-mail")
  const winner = await Promise.race([
    loggedIn.first().waitFor({ state: "visible", timeout: 60_000 }).then(() => "in" as const),
    loggedOut.first().waitFor({ state: "visible", timeout: 60_000 }).then(() => "out" as const),
  ]).catch(() => null)
  return winner ?? "unknown"
}

/**
 * Neither marker showed. Usually the portal changed the room page (the
 * "Moduler" button or the login form's "E-mail" field): treating it as a
 * logout would send the director to log in again and again.
 */
const SENTINEL_UNKNOWN =
  "Styreportalen viste verken innlogget eller utlogget side (fant ikke «Moduler» eller «E-mail»)"
