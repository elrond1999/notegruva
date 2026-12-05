/**
 * Read every row of one of the portal's MUI DataGrids (the Notearkiv list,
 * an entry's file list). The grid is virtualized: only the rows in view are
 * in the DOM, so we scroll it top to bottom and collect rows by `data-id`.
 * The footer reads "Antall rader: N" ("N av M" while a search narrows it),
 * which tells the caller whether it saw them all.
 */
import type { Locator } from "playwright"

export interface GridRow {
  /** The row's `data-id`. */
  id: string
  /** Cell text by column (`data-field`). */
  cells: Record<string, string>
  /** The first link in the row, if any. */
  href: string | null
}

export interface GridRead {
  rows: GridRow[]
  /** The row count the footer shows, or null when it has none. */
  shown: number | null
}

/**
 * The rows of `grid` (a `.MuiDataGrid-root`), waiting up to `waitMs` for the
 * first row: the grid renders "Ingen data funnet" before its data has
 * arrived, so an empty grid only counts as empty once that time has passed.
 */
export async function readGridRows(grid: Locator, waitMs = 15_000): Promise<GridRead> {
  const page = grid.page()
  const firstRow = grid.locator(".MuiDataGrid-row[data-id]").first()
  const hasRows = await firstRow
    .waitFor({ state: "attached", timeout: waitMs })
    .then(() => true)
    .catch(() => false)

  const seen = new Map<string, GridRow>()
  if (hasRows) {
    await grid.evaluate((el) => {
      const s = el.querySelector(".MuiDataGrid-virtualScroller")
      if (s) s.scrollTop = 0
    })
    // A generous cap: 400 steps of most of a screen is thousands of rows.
    for (let step = 0; step < 400; step++) {
      // No named helpers inside `evaluate` (see access.md: `__name`).
      const batch = await grid.evaluate((el) => {
        const rows = Array.from(el.querySelectorAll(".MuiDataGrid-row[data-id]")).map((r) => {
          const cells: Record<string, string> = {}
          r.querySelectorAll("[role=gridcell][data-field]").forEach((c) => {
            cells[c.getAttribute("data-field") ?? ""] = (c as HTMLElement).innerText.trim()
          })
          const a = r.querySelector("a[href]")
          return { id: r.getAttribute("data-id") ?? "", cells, href: a ? a.getAttribute("href") : null }
        })
        const s = el.querySelector(".MuiDataGrid-virtualScroller") as HTMLElement | null
        const atEnd = !s || s.scrollTop + s.clientHeight >= s.scrollHeight - 2
        if (s && !atEnd) s.scrollTop += Math.max(1, Math.floor(s.clientHeight * 0.8))
        return { rows, atEnd }
      })
      for (const row of batch.rows) if (row.id) seen.set(row.id, row)
      if (batch.atEnd) break
      await page.waitForTimeout(250)
    }
  }

  const footer = await grid
    .locator(".MuiDataGrid-footerContainer")
    .first()
    .innerText({ timeout: 2_000 })
    .catch(() => "")
  const m = footer.match(/Antall rader:\s*(\d+)/)
  return { rows: [...seen.values()], shown: m ? parseInt(m[1], 10) : null }
}
