/**
 * What the *Kostnad* tab shows of one org's month, in kroner and Norwegian.
 * Pure: the numbers come from `lib/metrics/service-cost.ts`.
 */
import type { OrgCostReport } from "@/lib/metrics/service-cost"

export interface CostLine {
  label: string
  kr: number
  note?: string
}

export interface CostSetLine {
  id: string
  title: string
  pages: number
  kr: number
}

export interface CostViewModel {
  totalKr: number
  lines: CostLine[]
  fixed: CostLine[]
  sets: CostSetLine[]
}

/** The first whole month with every measurement in place. */
export const FIRST_COST_MONTH = "2026-11"

export function costViewModel(report: OrgCostReport, usdNok: number): CostViewModel {
  const { cost } = report
  const kr = (usd: number) => usd * usdNok
  const optional = (label: string, usd: number, note?: string): CostLine[] =>
    usd > 0 ? [{ label, kr: kr(usd), note }] : []
  return {
    totalKr: kr(cost.totalUsd),
    lines: [
      {
        label: "Faste kostnader",
        kr: kr(cost.fixedUsd),
        note:
          report.payingOrgs > 1
            ? `Deres andel, delt likt på ${report.payingOrgs} organisasjoner`
            : "Det som må gå hele tiden, også når ingen skanner",
      },
      { label: "Lesing av sider", kr: kr(cost.computeUsd), note: "Maskinene som leser og sorterer sidene" },
      ...optional("Notelesing", cost.omrUsd, "Maskinen som leser notene på sider uten tittel"),
      ...optional("KI", cost.llmUsd, "Bruk av språkmodeller"),
      ...optional("Publisering til Styreportalen", cost.syncUsd),
      ...optional("Slettede notesett", cost.deletedSetsUsd, "Arbeid på notesett som ikke finnes lenger"),
      report.storageKnown
        ? { label: "Lagring", kr: kr(cost.storageUsd), note: `${formatGb(cost.storageBytes)} GB` }
        : { label: "Lagring", kr: 0, note: "Ikke målt ennå" },
    ],
    fixed: report.fixed.map((c) => ({
      label: c.name,
      kr: kr(c.usd),
      note: c.guess ? "Anslag" : c.shared ? "Brukes også av andre tjenester" : undefined,
    })),
    sets: report.sets
      .map((s) => ({ id: s.id, title: s.title || "Uten tittel", pages: s.pages, kr: kr(s.totalUsd) }))
      .sort((a, b) => b.kr - a.kr),
  }
}

function formatGb(bytes: number): string {
  return new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 }).format(bytes / 1e9)
}

/** "112 kr"; small amounts keep their øre ("0,14 kr"). */
export function formatKr(kr: number): string {
  const digits = kr > 0 && kr < 10 ? 2 : 0
  return `${new Intl.NumberFormat("nb-NO", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(kr)} kr`
}

/** "2026-11" as "november 2026". */
export function formatMonth(month: string): string {
  return new Intl.DateTimeFormat("nb-NO", { timeZone: "UTC", month: "long", year: "numeric" }).format(
    new Date(`${month}-01T12:00:00Z`),
  )
}

/** The month the address asks for, or the newest one when it asks for none that exists. */
export function pickMonth(asked: string | undefined, months: string[]): string {
  return months.find((m) => m === asked) ?? months[0] ?? FIRST_COST_MONTH
}
