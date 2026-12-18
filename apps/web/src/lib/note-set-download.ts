import type { PageEntry } from "@/app/_components/types"
import { sortPagesInPart } from "./page-order"
import { assemblePdf, type PdfProcessingLimits } from "./external/pdf-assemble"
import { planNotefils, type PlanFile } from "./external/styreportalen/notefil-plan"
import { writeZip } from "./external/zip"
import type { VoiceNames } from "./voice-names"

interface DownloadPage {
  id: string
  analysis: PageEntry["analysis"]
  pageCategory: PlanFile["pageCategory"] | null
  assignedInstrument: PlanFile["assignedInstrument"]
  sortOrder: number
}

export interface DownloadPart {
  name: string
  ids: string[]
}

// Keep the same grouping and renamed voices as Styreportalen.
// Within each part, use the corrected order shown in the voice table.
// Local downloads also include the cover, overview and unassigned music.
export function downloadParts(rows: DownloadPage[], names: VoiceNames): DownloadPart[] {
  const pages = [...rows].sort((a, b) => a.sortOrder - b.sortOrder)
  const plans = planNotefils(pages.map(page => ({
    ...page, fileId: page.id, pageCategory: page.pageCategory ?? "instrument", contentHash: "",
  })), names)
  const parts: DownloadPart[] = [
    { name: "Forside", ids: pages.filter(p => p.pageCategory === "cover").map(p => p.id) },
    { name: "Stemmeoversikt", ids: pages.filter(p => p.pageCategory === "overview").map(p => p.id) },
    ...plans.map(plan => ({ name: plan.filename, ids: sortPagesInPart(plan.files).map(p => p.fileId) })),
  ]
  const included = new Set(parts.flatMap(part => part.ids))
  parts.push({ name: "Ufordelte sider", ids: pages.filter(p => !included.has(p.id)).map(p => p.id) })
  return parts.filter(part => part.ids.length)
}

// Limit UTF-8 length as well as removing path separators and control characters.
export function safeName(value: string): string {
  const name = value.normalize("NFC").replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ").trim().replace(/^[. ]+|[. ]+$/g, "")
  return Array.from(name).slice(0, 55).join("").trim() || "Notesett"
}

export async function buildDownload(
  parts: DownloadPart[],
  zip: boolean,
  read: (id: string) => Promise<Buffer>,
  limits?: PdfProcessingLimits,
): Promise<Buffer> {
  const pdf = (ids: string[]) => assemblePdf(ids.map(id => ({ png: () => read(id) })), limits)
  if (!zip) return pdf(parts.flatMap(part => part.ids))

  const entries = new Map<string, Buffer>()
  for (const [index, part] of parts.entries()) {
    const number = String(index + 1).padStart(String(parts.length).length, "0")
    entries.set(`${number} - ${safeName(part.name)}.pdf`, await pdf(part.ids))
  }
  return writeZip(entries)
}
