/**
 * What a failed Styreportalen sync (or portal read) leaves behind, so a
 * failure caused by a change in the portal's UI can be fixed from the
 * evidence instead of by re-running it. One `SyncRecorder` per browser
 * context: it records a Playwright trace while we drive the portal and, on
 * failure, stores one zip in blob storage (`external-debug`):
 *
 * - `trace.zip`: the Playwright trace, cleaned of the session's secrets
 *   (`trace-redact.ts`). `npx playwright show-trace trace.zip` shows the DOM,
 *   network and console at every step.
 * - `screenshot.png`, `page.aria.yml` (the page's role tree, what our
 *   `getByRole` locators match), `page.html`
 * - `info.json`: the error, the step and voice it was on, the URL, the
 *   console tail
 *
 * Read one with `apps/web/scripts/sync-debug.mts`. Bundles are swept after
 * `KEEP_DAYS`. See `docs/specs/third-party-ingest-styreportalen.md#debugging-a-failed-sync`.
 */
import { randomUUID } from "node:crypto"
import { readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { BrowserContext, Page } from "playwright"
import { getDefaultStorageMode, getStorage } from "@/lib/storage"
import { logger } from "@/lib/log"
import type { Logger } from "@notegruva/log"
import { DeadlineError, withDeadline } from "./deadline"
import { redactTrace, secretsOf } from "./trace-redact"
import type { IngestProgress } from "./types"
import { readZip, writeZip } from "./zip"

const baseLog = logger("external-sync")

const CONSOLE_TAIL = 50
const KEEP_DAYS = 30
/** Each read of the page at failure time; a hung page must not hang the error. */
const READ_TIMEOUT_MS = 5_000
/** Starting a trace, dropping one, and reading the context's storage. */
const CONTEXT_CALL_MS = 30_000
/** Writing the trace zip: it grows with the sync, so it gets longer. */
const TRACE_SAVE_MS = 120_000

/**
 * Where a failure happened and where its bundle is. Stored on
 * `note_sets.external_ingest_error` and sent with the Sentry event.
 */
export interface SyncDebugInfo {
  /** The last progress step (`IngestStep`), or `probe` / `voices` / `archive` for a read. */
  step: string | null
  /** The voice being sent (1-based) when the step loops over voices. */
  fileIndex: number | null
  total: number | null
  /** The portal page the browser was on. */
  url: string | null
  /** The `external-debug` blob id, or null when nothing could be stored. */
  bundleId: string | null
}

export class SyncRecorder {
  private tracing = false
  private step: string | null = null
  private fileIndex: number | null = null
  private total: number | null = null
  private readonly consoleTail: string[] = []
  /** Area logger stamped with this run's ids (note set, portal). */
  readonly log: Logger

  constructor(
    private readonly context: BrowserContext,
    private readonly kind: "sync" | "read",
    private readonly ids: Record<string, unknown>,
  ) {
    this.log = baseLog.with(ids)
  }

  /** Keep the page's last console lines for the bundle. */
  watch(page: Page): void {
    page.on("console", (msg) => {
      this.consoleTail.push(`[${msg.type()}] ${msg.text()}`)
      if (this.consoleTail.length > CONSOLE_TAIL) this.consoleTail.shift()
    })
  }

  onProgress(progress: IngestProgress): void {
    if (progress.step !== this.step) this.log.info(`step ${progress.step}`)
    this.setStep(progress.step, progress.fileIndex, progress.total)
  }

  setStep(step: string, fileIndex?: number, total?: number): void {
    this.step = step
    this.fileIndex = fileIndex ?? null
    this.total = total ?? null
  }

  /** Start recording. Safe to call again; a trace that won't start is skipped. */
  async startTrace(): Promise<void> {
    if (this.tracing) return
    try {
      // No screencast: DOM snapshots render the page in the trace viewer, and
      // frames would make a long sync's bundle many times larger.
      await withDeadline(
        this.context.tracing.start({ screenshots: false, snapshots: true }),
        CONTEXT_CALL_MS,
        "tracing.start",
      )
      this.tracing = true
    } catch (err) {
      // A start that is only late may still finish, so the trace counts as
      // on: `dropTrace` must stop it before a password is typed.
      if (err instanceof DeadlineError) this.tracing = true
      this.log.warn("could not start the trace", { error: errorText(err) })
    }
  }

  /**
   * Throw away what was recorded. Called before a login, so the password the
   * director types is never in a trace; `startTrace` again after it. Throws
   * a `DeadlineError` when the stop hangs: the trace may still be recording,
   * so the caller must not go on to type a password.
   */
  async dropTrace(): Promise<void> {
    if (!this.tracing) return
    this.tracing = false
    await withDeadline(this.context.tracing.stop(), CONTEXT_CALL_MS, "tracing.stop").catch((err) => {
      if (err instanceof DeadlineError) throw err
    })
  }

  /**
   * Store the bundle for `err`. Never throws: a failure to record must not
   * hide the failure being recorded.
   */
  async capture(page: Page | null, err: unknown): Promise<SyncDebugInfo> {
    const open = page && !page.isClosed() ? page : null
    const where = {
      step: this.step,
      fileIndex: this.fileIndex,
      total: this.total,
      url: open?.url() ?? null,
    }
    try {
      const files = new Map<string, Buffer>()
      // Stop first, so reading the page below is not part of the trace.
      const raw = await this.stopTrace()
      const secrets = await this.secrets(open)
      const trace = raw ? writeZip(redactTrace(readZip(raw), secrets)) : null
      if (trace) files.set("trace.zip", trace)
      if (open) {
        const shot = await open.screenshot({ type: "png", timeout: READ_TIMEOUT_MS }).catch(() => null)
        if (shot) files.set("screenshot.png", shot)
        const aria = await open.locator("body").ariaSnapshot({ timeout: READ_TIMEOUT_MS }).catch(() => null)
        if (aria) files.set("page.aria.yml", Buffer.from(aria, "utf8"))
        const html = await withTimeout(open.content())
        if (html) files.set("page.html", Buffer.from(html, "utf8"))
      }
      const info = {
        kind: this.kind,
        at: new Date().toISOString(),
        ...this.ids,
        ...where,
        title: open ? await withTimeout(open.title()) : null,
        error: describeError(err),
        consoleTail: this.consoleTail,
      }
      files.set("info.json", Buffer.from(JSON.stringify(info, null, 2), "utf8"))

      // The non-trace files get the same secret scrub as the trace itself.
      const bundle = writeZip(redactTrace(files, secrets))
      const bundleId = randomUUID()
      const storage = getStorage(getDefaultStorageMode())
      await storage.upload(bundleId, "external-debug", bundle)
      const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000)
      await storage.deleteOlderThan?.("external-debug", cutoff).catch((e: unknown) => {
        this.log.warn("could not sweep old debug bundles", { error: errorText(e) })
      })
      return { ...where, bundleId }
    } catch (e) {
      this.log.warn("could not store the debug bundle", { error: errorText(e) })
      return { ...where, bundleId: null }
    }
  }

  /** Stop recording without keeping it (a sync that went fine). */
  async discard(): Promise<void> {
    // The sync is done: a stop that hangs must not turn it into a failure.
    await this.dropTrace().catch((err) => {
      this.log.warn("could not drop the trace", { error: errorText(err) })
    })
  }

  /** The raw trace zip. Never stored as is: it holds the session's tokens. */
  private async stopTrace(): Promise<Buffer | null> {
    if (!this.tracing) return null
    this.tracing = false
    const path = join(tmpdir(), `notegruva-trace-${randomUUID()}.zip`)
    const remove = () => rm(path, { force: true }).catch(() => {})
    const stopping = this.context.tracing.stop({ path })
    try {
      await withDeadline(stopping, TRACE_SAVE_MS, "tracing.stop")
      return await readFile(path)
    } catch (err) {
      this.log.warn("could not save the trace", { error: errorText(err) })
      // A stop that is only late still writes the raw zip: remove it then too.
      void stopping.then(remove, remove)
      return null
    } finally {
      await remove()
    }
  }

  /**
   * What to scrub from the bundle: the session's own values, and whatever is
   * typed in a password field on the page (the role tree in `page.aria.yml`
   * shows a textbox's value, password or not).
   */
  private async secrets(page: Page | null): Promise<string[]> {
    // A read that hangs throws, so `capture` stores no bundle: without the
    // session's values nothing in it could be scrubbed.
    const session = await withDeadline(
      this.context.storageState({ indexedDB: true }),
      CONTEXT_CALL_MS,
      "storageState",
    )
      .then(secretsOf)
      .catch((err) => {
        if (err instanceof DeadlineError) throw err
        return []
      })
    const passwords = page
      ? await page
          .locator('input[type="password"]')
          .evaluateAll((els) => els.map((el) => (el instanceof HTMLInputElement ? el.value : "")))
          .catch(() => [])
      : []
    return [...session, ...passwords.filter((p) => p.length > 0)]
  }
}

function describeError(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { message: String(err) }
  const code = "code" in err && typeof err.code === "string" ? err.code : undefined
  return { name: err.name, code, message: err.message, stack: err.stack }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function withTimeout<T>(p: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), READ_TIMEOUT_MS)
  })
  try {
    return await Promise.race([p.catch(() => null), timeout])
  } finally {
    clearTimeout(timer)
  }
}
