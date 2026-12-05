/**
 * "Lag nytt notesett" form. Fills metadata and submits via "Lagre og last
 * opp fil", which redirects to `/notearchive/upload_notefiles/<id>`.
 *
 * Anchored on the portal's `name="..."` attributes (`title`, `comment`,
 * `digital`, `complete`) — they're far more stable than the visual labels,
 * which are frequently bare `<label>` elements with no `for`/`id` linkage.
 *
 * Selectors and quirks: `docs/specs/third-party-ingest-styreportalen.md`.
 */
import type { Locator, Page } from "playwright"
import { RemoteValidationError, UnexpectedRemoteShapeError } from "../../errors"

const CREATE_URL = "https://drift.styreportalen.no/notearchive/create"

export interface CreateMetadata {
  title: string
  composer: string[]
  arranger: string[]
  comment: string
}

export class CreatePage {
  constructor(private readonly page: Page) {}

  async open(): Promise<void> {
    await this.page.goto(CREATE_URL, { waitUntil: "domcontentloaded" })
    // Wait for the actual title field — that's the real "page is usable"
    // signal. No `networkidle`: the portal has stray fetches that never settle.
    await this.titleField().waitFor({ state: "visible" })
  }

  /**
   * The real title field on `/notearchive/create`. The portal also renders an
   * organisation-switcher react-select combobox in the top nav, which sits
   * higher in the DOM than the form — using broad selectors like
   * `input[type=text]` would match that one first. Anchoring on `name="title"`
   * is the only stable way to disambiguate.
   */
  private titleField(): Locator {
    return this.page.locator('input[name="title"]').first()
  }

  /** The freeform comment textarea. */
  private commentField(): Locator {
    return this.page.locator('textarea[name="comment"]').first()
  }

  /**
   * Resolve a labelled react-select combobox by the form-group it sits in.
   * The portal renders comboboxes as DOM siblings of a bare `<label>` with
   * no `for`/`id` linkage, so we scope to the wrapping `.form-group` and
   * find the input that has `role="combobox"` inside it.
   */
  private comboboxByLabel(label: string): Locator {
    return this.page
      .locator(".form-group", { hasText: label })
      .locator('[role="combobox"]')
      .first()
  }

  async fillMetadata(meta: CreateMetadata): Promise<void> {
    if (!meta.title.trim()) {
      throw new RemoteValidationError("Tittel is required", "title")
    }
    await this.titleField().fill(meta.title)

    if (meta.composer[0]) {
      await pickOrCreateInCombobox(this.page, this.comboboxByLabel("Komponist"), meta.composer[0])
    }
    if (meta.arranger[0]) {
      await pickOrCreateInCombobox(this.page, this.comboboxByLabel("Arrangør"), meta.arranger[0])
    }
    if (meta.comment) {
      const comment = this.commentField()
      if ((await comment.count()) > 0) {
        await comment.fill(meta.comment)
      }
    }

    // `Komplett` defaults to true on creation; uncheck so the entry doesn't
    // claim complete while its files are still uploading. The sync sets the
    // real value at the end (`EntryPage.setComplete`). A missing checkbox
    // means the form changed: stop rather than leave the portal's "Ja".
    const komplett = this.page.locator('input[name="complete"]').first()
    if ((await komplett.count()) === 0) {
      throw new UnexpectedRemoteShapeError("Fant ikke «Komplett» på skjemaet for ny oppføring")
    }
    await komplett.setChecked(false)

    // `Digitalt` should always be checked — the files we upload are digital.
    const digitalt = this.page.locator('input[name="digital"]').first()
    if ((await digitalt.count()) > 0) {
      const checked = await digitalt.isChecked().catch(() => false)
      if (!checked) await digitalt.check().catch(() => {})
    }
  }

  /**
   * Click `Lagre og last opp fil`, wait for the redirect to
   * `/notearchive/upload_notefiles/<id>`, return the captured `<id>`.
   */
  async submit(): Promise<string> {
    await this.page.getByRole("button", { name: "Lagre og last opp fil" }).click()
    await this.page.waitForURL(/\/notearchive\/upload_notefiles\/[A-Za-z0-9]+/, { timeout: 60_000 })
    const match = this.page.url().match(/\/notearchive\/upload_notefiles\/([A-Za-z0-9]+)/)
    if (!match) {
      throw new UnexpectedRemoteShapeError(`Unable to capture externalId from ${this.page.url()}`)
    }
    return match[1]
  }
}

/**
 * Open the supplied react-select combobox, type `value`, and click either an
 * exact-match option or the synthetic `Create "<value>"` row.
 *
 * The combobox locator should already point at the input with
 * `role="combobox"` — `comboboxByLabel()` scopes by form-group so we don't
 * accidentally drive the org-switcher in the top nav.
 */
async function pickOrCreateInCombobox(
  page: Page,
  combobox: Locator,
  value: string,
): Promise<void> {
  await combobox.click()
  await combobox.fill(value)

  const list = page.getByRole("listbox").last()
  await list.waitFor({ state: "visible", timeout: 5_000 }).catch(() => {})

  const exact = list.getByRole("option", { name: value, exact: true })
  if (await exact.count()) {
    await exact.first().click()
    return
  }
  const create = list.getByRole("option", { name: `Create "${value}"` })
  if (await create.count()) {
    await create.first().click()
    return
  }
  // Fall back to pressing Enter — react-select usually accepts the typed value.
  await combobox.press("Enter")
}
