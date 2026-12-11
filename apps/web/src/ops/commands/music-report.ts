/**
 * How matching by music did over the last days: pages read, pages placed,
 * placed pages a person moved out again, suggestions made, taken and
 * refused, and what the reading cost (docs/spec, *Matching by music*).
 *
 *   pnpm ops music-report --days 30
 *
 * Read-only. Prints counts and amounts, never what was read from a page.
 */
import { InvalidArgumentError } from "@commander-js/extra-typings"
import { USD_NOK } from "@/lib/metrics/cost-prices"
import { readMusicReport } from "@/lib/music-report"
import { defineOpsCommand } from "@/ops/define"

/** A whole number of days, 1 to 366. */
export function parseDays(value: string): number {
  const days = Number(value)
  if (!Number.isInteger(days) || days < 1 || days > 366) {
    throw new InvalidArgumentError("expected a whole number of days, 1 to 366")
  }
  return days
}

const share = (part: number, whole: number): string => (whole > 0 ? ` (${Math.round((100 * part) / whole)} %)` : "")

export const musicReport = defineOpsCommand({
  name: "music-report",
  description: "matching by music over the last days: pages read, placed, moved out again, suggestions taken and refused, cost",
  mutates: false,
  options: (cmd) => cmd.option("--days <n>", "how many days back", parseDays, 30),
  async run({ options, log }) {
    const to = new Date()
    const report = await readMusicReport({ from: new Date(to.getTime() - options.days * 86_400_000), to })
    const row = (label: string, value: string) => log(`${label.padEnd(34)} ${value}`)
    log(`Matching by music, the last ${options.days} days`)
    row("pages read", `${report.pagesRead}, ${report.pagesFailed} could not be read, ${(report.readSec / 60).toFixed(1)} min`)
    row("pages placed by the pass", String(report.placed))
    row("  moved out again by a person", `${report.placedMovedOut}${share(report.placedMovedOut, report.placed)}`)
    row("suggestions made", String(report.suggested))
    row("  taken", `${report.suggestionsTaken}${share(report.suggestionsTaken, report.suggested)}`)
    row("  refused", `${report.suggestionsRefused}${share(report.suggestionsRefused, report.suggested)}`)
    row("OMR machine", `${report.machineBoots} boots, ${(report.machineLifeSec / 60).toFixed(1)} min alive`)
    row("cost of reading", `$${report.costUsd.toFixed(3)} (${(report.costUsd * USD_NOK).toFixed(2)} kr)`)
    if (report.pagesRead > 0) {
      row("  per page read", `${((report.costUsd * USD_NOK) / report.pagesRead).toFixed(3)} kr`)
    }
  },
})
