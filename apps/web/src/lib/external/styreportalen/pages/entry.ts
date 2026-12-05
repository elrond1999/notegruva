/**
 * Entry detail page at `/notearchive/noteset/<id>`. In the per-voice
 * upload flow this page is a stop between voices: after each voice is
 * committed on the upload page, we land here, read the new file's id, then
 * click the page's own "Last opp notefiler" link to return to a fresh upload
 * page. A re-sync that replaces a voice also deletes the old file here.
 *
 * The file list is an MUI DataGrid: one `.MuiDataGrid-row` per notefil, its
 * `data-id` the portal's id for the file, and an Info cell reading
 * `<Instrumentgruppe> - <Stemme>`. The grid renders only the rows in view,
 * so every lookup first narrows it with the page's "Søk" box.
 *
 * See `docs/specs/third-party-ingest-styreportalen.md#per-voice-upload-cycle-v1-implementation`.
 */
import type { Page } from "playwright"
import { UnexpectedRemoteShapeError } from "../../errors"
import { readGridRows } from "./grid"

/**
 * How long the entry's data may take to show after a page load. Usually 2 s,
 * but on 2026-10-28 one load took 12 s and the portal's own person list 36 s
 * before the heading came, so 20 s failed a sync whose files were all in.
 */
const LOADED_TIMEOUT_MS = 60_000

export class EntryPage {
  constructor(private readonly page: Page, private readonly externalId: string) {}

  url(): string {
    return `https://drift.styreportalen.no/notearchive/noteset/${this.externalId}`
  }

  /** Navigate to the noteset detail page if not already there. */
  async open(): Promise<void> {
    if (!this.page.url().includes(`/notearchive/noteset/${this.externalId}`)) {
      await this.page.goto(this.url(), { waitUntil: "domcontentloaded" })
    }
  }

  /** Load the detail page again, dropping any open modal or search. */
  async reload(): Promise<void> {
    await this.page.goto(this.url(), { waitUntil: "domcontentloaded" }).catch(() => {})
  }

  /**
   * From `/notearchive/noteset/<id>` click the green top-right "Last opp
   * notefiler" link to land on a fresh `/notearchive/upload_notefiles/<id>`
   * (file picker visible, staged area empty). Used by the per-voice ingest
   * loop to reach the next upload cycle. The portal preserves files
   * already committed; the picker only stages new ones.
   */
  async goToUploadPage(): Promise<void> {
    await this.open()
    const link = this.page
      .locator("button.btn-success, a.btn-success", { hasText: /Last opp notefiler/i })
      .first()
    await link.waitFor({ state: "visible", timeout: 15_000 })
    await Promise.all([
      this.page.waitForURL(/\/notearchive\/upload_notefiles\/[A-Za-z0-9]+/, { timeout: 30_000 }),
      link.click({ timeout: 10_000 }),
    ])
    await this.page.waitForLoadState("domcontentloaded", { timeout: 30_000 }).catch(() => {})
    // Brief settle so the next stage's evaluate() doesn't race the in-flight
    // hydration. See `retry.ts` — same root cause as our retry coverage.
    await this.page.waitForTimeout(800)
  }

  /**
   * Confirm a freshly committed voice is visible on the noteset detail page.
   * Run right after `UploadPage.commit()` (which redirects us here): proceeds
   * to the next iteration only after the portal has actually persisted the
   * file to this noteset.
   *
   * The portal renames the uploaded file using the assigned voice label —
   * e.g. our `... - Forside.pdf` is stored as `... Partitur.pdf` once we
   * assigned `Partitur`. So we search by the *matched* panel label (the
   * destination, not what we uploaded). Both the Filnavn and Info columns
   * render this label, so any row that survives the filter is a match.
   *
   * Strategy:
   *   1. Type the matched label into the page's Søk/Search/Filter input.
   *   2. Wait for an element whose text contains that label.
   *   3. If the input doesn't exist, fall back to scanning the rendered DOM.
   *
   * `\b…\b` word boundaries on the regex so e.g. `Tuba 1` doesn't accept
   * `Tuba 11` as a match — important on bands with many voices per family.
   */
  async verifyVoiceUploaded(matchedLabel: string): Promise<void> {
    await this.open()
    const re = new RegExp(`\\b${escapeRegex(matchedLabel)}\\b`, "i")
    const hit = this.page.getByText(re).first()

    await this.search(matchedLabel)

    try {
      await hit.waitFor({ state: "visible", timeout: 15_000 })
    } catch {
      throw new UnexpectedRemoteShapeError(
        `Stemme "${matchedLabel}" ikke synlig på notesett-siden etter commit — opplastingen kan ha mislyktes uten å gi feilmelding`,
      )
    }
  }

  /**
   * Whether the entry still exists. A deleted (or never created) id renders
   * the same page with the heading "undefined - undefined" and an empty file
   * list, and so does a live entry while its data loads. So wait
   * for the real heading (`<Arkivnummer> - <Tittel>`) and only call the entry
   * gone once it has not shown up in time while the placeholder has.
   */
  async exists(): Promise<boolean> {
    await this.page.goto(this.url(), { waitUntil: "domcontentloaded" })
    const real = this.heading()
    try {
      await real.first().waitFor({ state: "visible", timeout: LOADED_TIMEOUT_MS })
      return true
    } catch {
      const placeholder = this.page
        .locator("h1, h2, h3, h4")
        .filter({ hasText: /^\s*undefined - undefined\s*$/ })
      if (await placeholder.count()) return false
      throw new UnexpectedRemoteShapeError(
        "Fant verken tittel eller tom side på notesett-siden i Styreportalen",
      )
    }
  }

  /**
   * The ids of the notefils tagged with `stemme` (the matched panel label),
   * read from the file list's Info column. Call after `verifyVoiceUploaded`,
   * which has typed the label into the search box and waited for a hit.
   *
   * `shared`: the file carries more voices than `stemme` (a shared part under
   * the voice of each of its instruments). How the Info column prints several
   * voices is not known, so a row then counts when a cell holds the label as
   * whole words anywhere, not only at its end.
   */
  async notefilIds(stemme: string, opts: { shared?: boolean } = {}): Promise<string[]> {
    await this.open()
    await this.search(stemme)
    const wanted = stemme.trim().toLowerCase()
    // Match a cell, not the row: a row's text runs its cells together
    // ("…Alto sax 1Last ned"), so a word boundary after the label never hits.
    const filtered = await this.page
      .locator(".MuiDataGrid-row [role=gridcell]")
      .filter({ hasText: new RegExp(`\\b${escapeRegex(stemme)}\\b`, "i") })
      .first()
      .waitFor({ state: "visible", timeout: 15_000 })
      .then(() => true)
      .catch(() => false)
    if (!filtered) return []
    const rows = await this.page.locator(".MuiDataGrid-row[data-id]").evaluateAll((els) =>
      els.map((el) => ({
        id: el.getAttribute("data-id") ?? "",
        cells: Array.from(el.querySelectorAll("[role=gridcell]")).map((c) =>
          (c as HTMLElement).innerText.trim(),
        ),
      })),
    )
    const whole = new RegExp(`\\b${escapeRegex(stemme.trim())}\\b`, "i")
    return rows
      .filter((r) =>
        r.cells.some((text) => {
          if (opts.shared) return whole.test(text)
          const at = text.lastIndexOf(" - ")
          return at > 0 && text.slice(at + 3).trim().toLowerCase() === wanted
        }),
      )
      .map((r) => r.id)
      .filter(Boolean)
  }

  /**
   * The voice (Stemme) of every notefil in the entry, read from the Info
   * column (`<Instrumentgruppe> - <Stemme>`) of the whole file list. Used
   * before uploading a voice the entry may already have (a hand-made entry,
   * or one another note set filled). The search box is cleared first: the
   * grid can come back filtered from an earlier visit.
   */
  async voiceLabels(): Promise<string[]> {
    await this.open()
    await this.search("")
    const { rows } = await readGridRows(this.page.locator(".MuiDataGrid-root").first())
    return rows.flatMap((row) => {
      const info = row.cells.info ?? ""
      const at = info.lastIndexOf(" - ")
      const stemme = (at > 0 ? info.slice(at + 3) : info).trim()
      return stemme ? [stemme] : []
    })
  }

  /**
   * The ids of notefils tagged with `stemme` that are not in `known`, once at
   * least one shows up. The file list fills from a live query after the
   * commit redirect, so a fresh row can lag a little behind. Empty when none
   * appeared in time.
   */
  async waitForNewNotefils(
    stemme: string,
    known: ReadonlySet<string>,
    opts: { shared?: boolean; timeoutMs?: number } = {},
  ): Promise<string[]> {
    const deadline = Date.now() + (opts.timeoutMs ?? 20_000)
    for (;;) {
      const fresh = (await this.notefilIds(stemme, opts)).filter((id) => !known.has(id))
      if (fresh.length > 0 || Date.now() > deadline) return fresh
      await this.page.waitForTimeout(1_500)
    }
  }

  /**
   * Delete one notefil: its row's pencil opens "Rediger notefil", whose
   * "Slett notefil" deletes it after a confirm. Only the row with exactly
   * this `data-id` is touched. Throws when the row is not found or does not
   * go away, so the caller can report the old file as kept.
   */
  async deleteNotefil(notefilId: string, stemme: string): Promise<void> {
    await this.open()
    await this.search(stemme)
    const row = this.page.locator(`.MuiDataGrid-row[data-id="${notefilId}"]`)
    try {
      await row.waitFor({ state: "visible", timeout: 15_000 })
    } catch {
      throw new UnexpectedRemoteShapeError(`Fant ikke notefil ${notefilId} (${stemme})`)
    }
    await row.locator("button.btn-link").last().click()

    const modal = this.page.locator(".modal.show", { hasText: "Rediger notefil" })
    await modal.waitFor({ state: "visible", timeout: 15_000 })
    // The confirm has not been seen live yet: accept a native confirm or a
    // SweetAlert2 popup (what the voice list's delete uses).
    this.page.once("dialog", async (d) => {
      if (d.type() === "confirm" || d.type() === "alert") await d.accept().catch(() => {})
    })
    await modal.getByRole("button", { name: /^Slett notefil$/i }).click()
    const swalConfirm = this.page.locator(".swal2-popup .swal2-confirm")
    await swalConfirm
      .waitFor({ state: "visible", timeout: 5_000 })
      .then(() => swalConfirm.click())
      .catch(() => {})

    try {
      await row.waitFor({ state: "detached", timeout: 30_000 })
    } catch {
      throw new UnexpectedRemoteShapeError(
        `Notefil ${notefilId} (${stemme}) er fortsatt i listen etter sletting`,
      )
    }
  }

  /**
   * The entry's `Komplett` flag. The details card shows it as a disabled
   * `input[name="complete"]`, which renders checked before the entry's data
   * has loaded, so the page is loaded fresh and read once the real heading
   * is up.
   */
  async complete(): Promise<boolean> {
    await this.reload()
    await this.heading().first().waitFor({ state: "visible", timeout: LOADED_TIMEOUT_MS })
    const box = this.completeBox()
    if ((await box.count()) === 0) {
      throw new UnexpectedRemoteShapeError("Fant ikke «Komplett» på oppføringen i Styreportalen")
    }
    return box.isChecked()
  }

  /**
   * Set the entry's `Komplett` flag, then load the page again and check the
   * portal kept it. The details card's pencil turns it into a form (the same
   * fields as the create form); the green check button saves it, after which
   * the fields are disabled again. Checked live 2026-10-28, see the spec's
   * "Komplett" section. Does nothing when the flag already has the value.
   */
  async setComplete(value: boolean): Promise<void> {
    if ((await this.complete()) === value) return

    await this.page.locator("button.btn-primary:has(em.fa-pen)").first().click({ timeout: 15_000 })
    const box = this.page.locator('input[name="complete"]:enabled').first()
    await box.waitFor({ state: "visible", timeout: 15_000 })
    await box.setChecked(value)
    await this.page.locator('button[type="submit"]:has(em.fa-check)').first().click({ timeout: 15_000 })
    await this.page
      .locator('input[name="complete"]:disabled')
      .first()
      .waitFor({ state: "attached", timeout: 15_000 })

    if ((await this.complete()) !== value) {
      throw new UnexpectedRemoteShapeError(
        `«Komplett» ble ikke lagret som «${value ? "Ja" : "Nei"}» på oppføringen i Styreportalen`,
      )
    }
  }

  /** The `<Arkivnummer> - <Tittel>` heading, shown once the entry has loaded. */
  private heading() {
    return this.page.locator("h1, h2, h3, h4").filter({ hasText: /^\s*\d+ - / })
  }

  private completeBox() {
    return this.page.locator('input[name="complete"]').first()
  }

  /** Narrow the file list with the page's search box, when it has one. */
  private async search(value: string): Promise<void> {
    const search = this.page
      .locator(
        [
          'input[type="search"]',
          'input[placeholder*="øk" i]',
          'input[placeholder*="ilter" i]',
          'input[placeholder*="earch" i]',
        ].join(", "),
      )
      .first()
    // The grid (and its box) renders a few seconds after the page loads.
    await search.waitFor({ state: "visible", timeout: 20_000 }).catch(() => {})
    if (!(await search.count())) return
    await search.click().catch(() => {})
    await search.fill("")
    await search.fill(value)
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
