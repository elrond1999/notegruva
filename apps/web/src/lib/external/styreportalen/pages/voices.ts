/**
 * The band's voice list at `/notearchive/voices` (Notearkiv → Administrer →
 * Stemmer). It is the list the upload page's Stemmer panel offers, so a voice
 * has to exist here before a notefil can be tagged with it. See
 * `docs/specs/third-party-ingest-styreportalen.md#creating-missing-voices`.
 *
 * DOM (checked live 2026-10-20): one plain `<table>` with headers
 * `| Stemme | Instrumentgruppe | Meta 1 | Meta 2 | Skjult`, every row rendered
 * (no paging), and a "Vis skjulte" checkbox that adds hidden voices. "Legg til
 * ny stemme" opens a Bootstrap `.modal.show` with a `Navn` text input, an
 * `Instrumentgruppe` react-select (`role=option` rows named exactly like the
 * 17 groups) and `Avbryt` / `Opprett` buttons. A single "Søk" input filters
 * the table in the browser, ignoring case.
 *
 * Paging: 77 voices showed on one page, but a bigger list was never seen. A
 * list we only see part of would make us create duplicates, so `list()` refuses
 * (`VoiceListIncompleteError`) when the table shows any sign of paging, and
 * `create()` searches for the exact name before it adds anything.
 */
import type { Locator, Page } from "playwright"
import { UnexpectedRemoteShapeError, VoiceListIncompleteError } from "../../errors"
import { retryTransient } from "../../retry"
import type { StyreportalenGruppe } from "../instrument-map"
import type { PortalVoice } from "../voice-plan"

const VOICES_URL = "https://drift.styreportalen.no/notearchive/voices"

/** Pager controls and counts ("1–100 av 230", "Neste", "Vis flere"). */
const PAGER_SELECTOR = '.pagination, [class*="pagination"], [class*="Pagination"]'
const PAGER_BUTTON = /^(neste|forrige|vis flere|last flere|last inn flere|next|previous|load more|show more)\b/i
const PAGER_COUNT = /\d+\s*[-–]\s*\d+\s+(av|of)\s+\d+/i

export class VoicesPage {
  constructor(private readonly page: Page) {}

  async open(): Promise<void> {
    if (!this.page.url().startsWith(VOICES_URL)) {
      await this.page.goto(VOICES_URL, { waitUntil: "domcontentloaded" })
    }
    await this.page.locator("table tbody tr").first().waitFor({ state: "visible" })
  }

  /**
   * Every voice, hidden ones included (so we never create a duplicate of one).
   * Throws `VoiceListIncompleteError` when the table looks paged.
   */
  async list(): Promise<PortalVoice[]> {
    await this.showHidden()
    await this.assertSinglePage()
    return this.readRows()
  }

  /**
   * Whether a voice with exactly this name (ignoring case) exists, found via
   * the page's own search box so it works even if the table pages. Throws when
   * the search box isn't there: better no voice than a duplicate.
   */
  async exists(name: string): Promise<boolean> {
    await this.showHidden()
    const search = this.page.locator('input[placeholder="Søk"]')
    if ((await search.count()) !== 1) {
      throw new UnexpectedRemoteShapeError("Fant ikke søkefeltet på /notearchive/voices")
    }
    try {
      await search.fill(name)
      await this.page.waitForTimeout(600)
      const wanted = name.toLowerCase()
      return (await this.readRows()).some((r) => r.name.toLowerCase() === wanted)
    } finally {
      await search.fill("")
      await this.page.waitForTimeout(300)
    }
  }

  private async showHidden(): Promise<void> {
    const showHidden = this.page
      .locator("label.form-check-label", { hasText: /Vis skjulte/i })
      .locator("input[type=checkbox]")
      .first()
    if ((await showHidden.count()) > 0 && !(await showHidden.isChecked())) {
      await showHidden.check()
      await this.page.waitForTimeout(500)
    }
  }

  private async assertSinglePage(): Promise<void> {
    // The table's own card: the nearest ancestor that also holds the buttons.
    const card = this.page
      .locator("div", { has: this.page.locator("table"), hasText: /Legg til ny stemme/i })
      .last()
    const pagers = await card.locator(PAGER_SELECTOR).count()
    const buttons = await card.locator("button, a").allInnerTexts()
    const pagerButton = buttons.find((t) => PAGER_BUTTON.test(t.trim()))
    const count = (await card.innerText()).match(PAGER_COUNT)?.[0]
    if (pagers > 0 || pagerButton || count) {
      throw new VoiceListIncompleteError(
        `Stemmelisten i Styreportalen ser ut til å ha flere sider (${
          count ?? pagerButton ?? "pager"
        }); oppretter ingen stemmer for å unngå duplikater`,
      )
    }
  }

  private async readRows(): Promise<PortalVoice[]> {
    // No named helpers inside `evaluate`: tsx/esbuild wraps them in a
    // `__name()` call that does not exist in the page ("__name is not defined").
    const rows = await retryTransient(() =>
      this.page.locator("table").first().evaluate((table) => {
        const headers = Array.from(table.querySelectorAll("thead th")).map((th) =>
          (th as HTMLElement).innerText.trim(),
        )
        const nameCol = headers.indexOf("Stemme")
        const groupCol = headers.indexOf("Instrumentgruppe")
        const hiddenCol = headers.indexOf("Skjult")
        if (nameCol < 0 || groupCol < 0) return null
        return Array.from(table.querySelectorAll("tbody tr")).map((tr) => {
          const cells = Array.from(tr.querySelectorAll("td")).map((td) =>
            (td as HTMLElement).innerText.trim(),
          )
          return {
            name: cells[nameCol] ?? "",
            gruppe: cells[groupCol] ?? "",
            hidden: hiddenCol >= 0 && cells[hiddenCol] === "Ja",
          }
        })
      }),
    )
    if (!rows) {
      throw new UnexpectedRemoteShapeError("Fant ikke Stemme-tabellen på /notearchive/voices")
    }
    return rows.filter((r) => r.name)
  }

  /**
   * Create one voice and wait for it to show up in the table. Searches for the
   * exact name first and leaves an existing voice alone ("exists"). Throws when
   * the form can't be opened (no admin rights) or the row never appears.
   */
  async create(voice: {
    name: string
    gruppe: StyreportalenGruppe
  }): Promise<"created" | "exists"> {
    if (await this.exists(voice.name)) return "exists"

    const add = this.page.getByRole("button", { name: /^Legg til ny stemme$/i }).first()
    if ((await add.count()) === 0 || (await add.isDisabled())) {
      throw new UnexpectedRemoteShapeError(
        "Mangler tilgang til å opprette stemmer i Styreportalen",
      )
    }
    await add.click()

    const modal = this.page.locator(".modal.show").first()
    await modal.waitFor({ state: "visible", timeout: 10_000 })
    // The modal fades in; fields clicked mid-animation drop the input.
    await this.page.waitForTimeout(400)

    await modal.locator('input[placeholder="Navn"]').first().fill(voice.name)
    await pickOption(this.page, comboboxByLabel(modal, "Instrumentgruppe"), voice.gruppe)

    await modal.getByRole("button", { name: /^Opprett$/i }).first().click()
    await modal.waitFor({ state: "hidden", timeout: 15_000 })

    await this.page
      .locator("table tbody tr td", { hasText: new RegExp(`^${escapeRegExp(voice.name)}$`) })
      .first()
      .waitFor({ state: "visible", timeout: 15_000 })
    return "created"
  }
}

function comboboxByLabel(scope: Locator, label: string): Locator {
  return scope.locator(".form-group", { hasText: label }).locator('[role="combobox"]').first()
}

async function pickOption(page: Page, combobox: Locator, value: string): Promise<void> {
  await combobox.click()
  await combobox.fill(value)
  const option = page.getByRole("option", { name: value, exact: true }).first()
  await option.waitFor({ state: "visible", timeout: 5_000 })
  await option.click()
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
