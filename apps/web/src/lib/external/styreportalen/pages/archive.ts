/**
 * The Notearkiv list at `/notearchive`: every note set entry the band has,
 * made by Notegruva or by hand. Read before a first upload so a song that
 * is already in the archive gets its new voices added to that entry instead
 * of a second entry. See
 * `docs/specs/third-party-ingest-styreportalen.md#adding-to-an-existing-entry`.
 *
 * The list is an MUI DataGrid. Columns by `data-field`: `title` (a link to
 * `/notearchive/noteset/<id>`), `organizer` (Arrangør), `archive_number`,
 * `notefiles_count`, and more we do not read. A row's `data-id` is
 * `<id>-<index>`. The "Søk" box filters the rows on a substring and the grid
 * may come back from an earlier visit already filtered, so we clear it first.
 */
import type { Page } from "playwright"
import type { ArchiveEntry } from "../entry-match"
import { readGridRows } from "./grid"

const LIST_URL = "https://drift.styreportalen.no/notearchive"

export interface ArchiveList {
  entries: ArchiveEntry[]
  /** False when the footer counts more rows than we could read. */
  complete: boolean
}

export class ArchivePage {
  constructor(private readonly page: Page) {}

  async open(): Promise<void> {
    await this.page.goto(LIST_URL, { waitUntil: "domcontentloaded" })
  }

  /** Every entry in the list. An empty archive takes the grid's full wait. */
  async list(): Promise<ArchiveList> {
    const search = this.page.getByPlaceholder("Søk", { exact: true }).first()
    await search.waitFor({ state: "visible", timeout: 30_000 }).catch(() => {})
    if ((await search.count()) && (await search.inputValue().catch(() => ""))) {
      await search.fill("")
    }

    const { rows, shown } = await readGridRows(this.page.locator(".MuiDataGrid-root").first(), 20_000)
    const entries = rows.flatMap((row): ArchiveEntry[] => {
      const fromHref = row.href?.match(/\/notearchive\/noteset\/([A-Za-z0-9]+)/)?.[1]
      const externalId = fromHref ?? row.id.replace(/-\d+$/, "")
      const title = row.cells.title ?? ""
      if (!externalId || !title) return []
      const count = parseInt(row.cells.notefiles_count ?? "", 10)
      return [
        {
          externalId,
          title,
          arranger: row.cells.organizer || null,
          archiveNumber: row.cells.archive_number || null,
          fileCount: Number.isFinite(count) ? count : null,
          noteSetId: null,
        },
      ]
    })
    return { entries, complete: shown === null || entries.length >= shown }
  }
}
