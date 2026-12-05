import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import type { CostViewModel } from "@/lib/cost-view-model"
import { CostView } from "./cost-view"

export default {
  title: "Cost View",
} satisfies Meta

const model: CostViewModel = {
  totalKr: 374,
  lines: [
    { label: "Faste kostnader", kr: 249, note: "Det som må gå hele tiden, også når ingen skanner" },
    { label: "Lesing av sider", kr: 108, note: "Maskinene som leser og sorterer sidene" },
    { label: "KI", kr: 2.9, note: "Bruk av språkmodeller" },
    { label: "Publisering til Styreportalen", kr: 0.98 },
    { label: "Slettede notesett", kr: 4.1, note: "Arbeid på notesett som ikke finnes lenger" },
    { label: "Lagring", kr: 9.2, note: "52,7 GB" },
  ],
  fixed: [
    { label: "Nettstedet (532 timer oppe)", kr: 95 },
    { label: "SFTP-serveren for skrivere", kr: 29 },
    { label: "Disk for stoppede maskiner", kr: 34, note: "Anslag" },
    { label: "Database (PlanetScale)", kr: 38, note: "Brukes også av andre tjenester" },
  ],
  sets: [
    { id: "a", title: "Eksempelmarsj", pages: 372, kr: 5.18 },
    { id: "b", title: "En veldig lang tittel på et notesett som ikke får plass på én linje på telefon", pages: 48, kr: 0.71 },
    { id: "c", title: "Uten tittel", pages: 1, kr: 0.02 },
  ],
}

export const Ongoing: StoryFn = () => <CostView month="2026-11" months={["2026-11"]} ongoing model={model} />

export const SeveralMonths: StoryFn = () => (
  <CostView month="2026-11" months={["2027-01", "2026-12", "2026-11"]} ongoing={false} model={model} />
)

export const StorageNotCounted: StoryFn = () => (
  <CostView
    month="2026-11"
    months={["2026-11"]}
    ongoing
    model={{ ...model, lines: [...model.lines.slice(0, 2), { label: "Lagring", kr: 0, note: "Ikke målt ennå" }] }}
  />
)

export const Nothing: StoryFn = () => (
  <CostView month="2026-12" months={["2026-12", "2026-11"]} ongoing model={null} />
)
