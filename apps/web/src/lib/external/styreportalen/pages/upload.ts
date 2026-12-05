/**
 * Upload step at `/notearchive/upload_notefiles/<id>`. Drives the per-voice
 * upload-then-assign-then-commit cycle described in
 * `docs/specs/third-party-ingest-styreportalen.md#upload-mechanism-verified-live-2026-05-08`.
 *
 * Per-voice cycle:
 *   1. open() — navigate to /upload_notefiles/<id>, defuse beforeunload
 *   2. uploadOne(file) — setInputFiles with one PDF, wait for upload XHRs
 *   3. assignVoiceToRow(filename, targets) — check row, check voice(s), click Knytt
 *   4. commit() — click top-right "Last opp notefiler", wait for /noteset/<id>
 *   5. (caller navigates back to /upload_notefiles/<id> for the next voice via
 *      the noteset page's own "Last opp notefiler" link, then loops to step 1)
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Page } from "playwright"
import { UploadFailedError, UnexpectedRemoteShapeError } from "../../errors"
import { retryTransient } from "../../retry"
import { matchVoices } from "../voice-match"
import type { VoiceTarget } from "../voice-match"

export interface UploadFile {
  /** Filename to send (without extension is OK; the portal accepts both). */
  filename: string
  /** PDF bytes. */
  content: Buffer
}

export class UploadPage {
  constructor(private readonly page: Page, private readonly externalId: string) {}

  url(): string {
    return `https://drift.styreportalen.no/notearchive/upload_notefiles/${this.externalId}`
  }

  async open(): Promise<void> {
    if (!this.page.url().includes(`/notearchive/upload_notefiles/${this.externalId}`)) {
      await this.page.goto(this.url(), { waitUntil: "domcontentloaded" })
    }
    await this.settle()
    await this.defuseBeforeUnload()
  }

  /**
   * Force a fresh load of the upload page, discarding any staged-but-not-
   * yet-committed file. Used after we abandon a voice (e.g. its stemme
   * isn't in the band's panel) so the next iteration starts clean.
   */
  async reloadFresh(): Promise<void> {
    await this.defuseBeforeUnload()
    await retryTransient(() =>
      this.page.evaluate(() => {
        window.onbeforeunload = null
        window.location.replace(window.location.href)
      }),
    )
    await this.settle()
    await this.defuseBeforeUnload()
  }

  async defuseBeforeUnload(): Promise<void> {
    // Wrapped in retry: this `evaluate` runs right after navigations, and
    // sometimes lands while the framework is still hydrating, which throws
    // "Execution context was destroyed". A short retry handles that.
    await retryTransient(() =>
      this.page.evaluate(() => {
        window.onbeforeunload = null
        // Inline, not a named const: tsx wraps named helpers in `__name()`,
        // which does not exist in the browser (see styreportalen-docs/access.md).
        window.addEventListener(
          "beforeunload",
          (e: BeforeUnloadEvent) => {
            e.stopImmediatePropagation()
            return undefined
          },
          { capture: true },
        )
      }),
    )
    this.page.on("dialog", async (d) => {
      if (d.type() === "beforeunload") await d.accept().catch(() => {})
    })
  }

  /**
   * Brief settle after a navigation. Some of our evaluate() calls run right
   * after a goto/click and race the post-navigation hydration; an extra
   * load-state wait + a short fixed delay reduces "Execution context was
   * destroyed" without slowing the happy path noticeably.
   */
  private async settle(): Promise<void> {
    await this.page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => {})
    await this.page.waitForTimeout(800)
  }

  /**
   * Stream a single PDF to the portal's hidden file input and wait for the
   * file row to render. We pass file paths (not buffers) to sidestep
   * Playwright's 50 MB inline-buffer limit; the disk-path mode has no cap.
   */
  async uploadOne(file: UploadFile): Promise<void> {
    const input = this.page.locator('input[type=file][accept="application/pdf"]').first()
    await input.waitFor({ state: "attached", timeout: 15_000 })
    // The file input is in the DOM well before React mounts the upload
    // component and attaches its onChange handler (measured ~3 s on a
    // healthy connection). Firing setInputFiles too early lands the file
    // list on a "dead" input and the upload never starts. Wait for the
    // visible "Velg filer" button — it's part of the same React component
    // and only renders once the handler is bound.
    await this.page
      .getByRole("button", { name: /^Velg filer$/i })
      .first()
      .waitFor({ state: "visible", timeout: 30_000 })

    const dir = await mkdtemp(join(tmpdir(), "notegruva-upload-"))
    try {
      const filename = file.filename.endsWith(".pdf") ? file.filename : `${file.filename}.pdf`
      const filePath = join(dir, filename)
      await writeFile(filePath, file.content)
      if (
        process.env.NODE_ENV !== "production" &&
        process.env.NOTEGRUVA_DEBUG_DUMP_PDF === "1"
      ) {
        const debugDir = "/tmp/notegruva-debug-uploads"
        const { mkdir, copyFile } = await import("node:fs/promises")
        await mkdir(debugDir, { recursive: true }).catch(() => {})
        await copyFile(filePath, join(debugDir, filename)).catch(() => {})
        // eslint-disable-next-line no-console
        console.log(`[external-ingest] dumped ${filename} to ${debugDir}`)
      }
      await input.setInputFiles([filePath])

      // CRITICAL: keep the temp file on disk until the upload has actually
      // completed. Playwright's `setInputFiles` does NOT copy bytes into
      // the browser — it points the input's File at the path on disk, and
      // Chromium reads the bytes lazily when the page's JS calls
      // `file.slice()` / `FileReader`. The portal's React handler reads
      // the file ~3 s later to stream it to Firebase Storage. If we
      // delete the temp file before that read happens, the Firebase
      // upload sends 0 bytes and the portal cheerfully stores an empty
      // file (metadata only). Wait for the row to settle below before
      // letting the `finally` rm the directory.

      // Confirm React reacted (spinner OR row appears within 15 s) —
      // surfaces the "spinner-forever" failure mode as a clear error
      // rather than a long hang.
      const spinner = this.page.locator(".ball-pulse")
      const anyRow = this.page.locator(".card-body table tbody tr")
      const sawReaction = await Promise.race([
        spinner.first().waitFor({ state: "visible", timeout: 15_000 }).then(() => true).catch(() => false),
        anyRow.first().waitFor({ state: "visible", timeout: 15_000 }).then(() => true).catch(() => false),
      ])
      if (!sawReaction) {
        throw new UploadFailedError(
          "Portalen reagerte ikke på filvalget innen 15 s, så filen ble ikke lastet opp",
        )
      }

      // Wait for the row with the uploaded filename to appear.
      const stem = file.filename.replace(/\.pdf$/i, "")
      const row = this.page.locator(".card-body table tbody tr", { hasText: stem }).first()
      await row.waitFor({ state: "visible", timeout: 2 * 60 * 1000 })

      // Wait for the row's status icon to settle (red `fa-times` =
      // uploaded, awaiting assignment; or green `fa-check` = already
      // assigned). This is also the signal that Chromium is done reading
      // bytes from the temp file, so the `finally` rm below is safe.
      const settled = row.locator(
        "em.fa-times.text-danger, em.fas.fa-times.text-danger, em.fa-check.text-success, em.fas.fa-check.text-success",
      )
      await settled
        .first()
        .waitFor({ state: "visible", timeout: 5 * 60 * 1000 })
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }

  /**
   * Assign one or more voices to the named file row. Steps:
   *   1. Find the row by filename, click its leftmost checkbox (this populates
   *      the right-hand Stemmer panel with the band's full voice list).
   *   2. For each target, find the `<li>` whose `<span>` text matches and
   *      click the contained `<input type=checkbox>`. A shared part ticks
   *      one voice per instrument it names (`matchVoices`).
   *   3. Click "Knytt stemmer til fil" — file's Status icon transitions from
   *      `fa-times text-danger` (red ✕) to `fa-check text-success` (green ✓)
   *      and the voice names appear in the Stemmer column.
   */
  async assignVoiceToRow(
    filename: string,
    targets: ReadonlyArray<VoiceTarget>,
  ): Promise<string[]> {
    if (targets.length === 0) return []
    const stem = filename.replace(/\.pdf$/i, "")
    const row = this.page.locator(".card-body table tbody tr", { hasText: stem }).first()
    await row.waitFor({ state: "visible", timeout: 30_000 })

    // (1) row checkbox — leftmost <input type=checkbox> inside the row
    const rowCheckbox = row.locator("input[type=checkbox]").first()
    await rowCheckbox.click()

    // (2) right-panel voice checkboxes
    // Stemmer panel sits in its own `.card`, identifiable by the "Stemmer"
    // header. Each voice is an <li> with a <span> for the label and an
    // <input type=checkbox> sibling.
    const stemmerCard = this.page
      .locator(".card-default", { has: this.page.locator(".card-header", { hasText: /^Stemmer/ }) })
      .first()
    await stemmerCard.locator("li").first().waitFor({ state: "visible", timeout: 10_000 })

    // Capture all panel labels once so we can match case-insensitively and
    // produce a useful error if our derived label doesn't appear. Retry on
    // "Execution context was destroyed" — happens when the panel is still
    // hydrating after the row checkbox click.
    const panelLabels: string[] = await retryTransient(() =>
      stemmerCard.evaluate((card) => {
        return Array.from(card.querySelectorAll("li span"))
          .map((s) => (s as HTMLElement).innerText.trim())
          .filter(Boolean)
      }),
    )

    const matched: string[] = []
    for (const target of targets) {
      const wanted = target.label
      // One voice, or for a shared part the voice of each of its instruments.
      const found = matchVoices(target, panelLabels).filter((m) => !matched.includes(m))
      if (found.length === 0) {
        throw new UnexpectedRemoteShapeError(
          `Stemme "${wanted}" finnes ikke i bandets stemmer-panel. Tilgjengelige: ${panelLabels.join(", ")}`,
        )
      }
      if (found.length > 1 || found[0].toLowerCase() !== wanted.toLowerCase()) {
        // eslint-disable-next-line no-console
        console.log(`[external-ingest] fuzzy-matched "${wanted}" → "${found.join('" + "')}"`)
      }
      for (const match of found) {
        matched.push(match)
        const voiceCheckbox = stemmerCard
          .locator("li")
          .filter({ has: this.page.locator(`span:text-is("${match}")`) })
          .locator("input[type=checkbox]")
          .first()
        await voiceCheckbox.click()
      }
    }

    // (3) Knytt stemmer til fil
    const knytt = this.page.getByRole("button", { name: /Knytt stemmer til fil/i }).first()
    await knytt.waitFor({ state: "visible", timeout: 10_000 })
    // Allow Playwright to wait through the disabled→enabled transition.
    await knytt.click({ timeout: 10_000 })

    // Wait for the row's status to flip to green ✓.
    await row
      .locator("em.fa-check.text-success, em.fas.fa-check.text-success")
      .first()
      .waitFor({ state: "visible", timeout: 30_000 })

    return matched
  }

  /**
   * Click the green top-right "Last opp notefiler" — commits the staged file
   * to the noteset and redirects to `/notearchive/noteset/<id>`.
   */
  async commit(): Promise<void> {
    const top = this.page
      .locator("button.btn-success", { hasText: /Last opp notefiler/i })
      .first()
    await top.waitFor({ state: "visible", timeout: 15_000 })
    await Promise.all([
      this.page.waitForURL(/\/notearchive\/noteset\/[A-Za-z0-9]+/, { timeout: 60_000 }),
      top.click({ timeout: 10_000 }),
    ])
    await this.settle()
  }
}
