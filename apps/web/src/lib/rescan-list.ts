/**
 * The pure half of *Trenger ny skann* (docs/use-cases.md, *Workflow* →
 * *Rescans*): turning flagged pages into one line per voice, grouped by note
 * set, for the `/ny-skann` list and the top bar's count. No imports from the
 * db or auth layer, so it can be unit tested and used from client code.
 */
import { formatVoiceHeading, headingWithPart, sharedVoiceHeading } from "@/lib/voice-heading"
import { voiceNameId } from "@/lib/voice-names"

/** A page of a set that has at least one flagged page. Duplicates and
 *  ignored pages are left out by the loader: they are not what the set has. */
export interface RescanSourcePage {
  id: string
  noteSetId: string
  noteSetTitle: string | null
  pageCategory: "overview" | "instrument" | "cover" | "score" | null
  assignedInstrument: unknown
  sortOrder: number
  updatedAt: number | null
  rescanRequestedAt: Date | null
  rescanRequestedBy: string | null
}

export interface RescanVoice {
  /** Stable within the set: instrument, key, voice, clef and flex part, or the page kind. */
  key: string
  label: string
  /** The flagged pages, in the set's order. */
  pages: Array<{ id: string; updatedAt: number | null }>
  /** How many pages the voice has in all, flagged or not. */
  totalPages: number
  requestedAt: Date
  requestedBy: string | null
}

export interface RescanSet {
  noteSetId: string
  title: string | null
  /** Where the set's pages are: the set's page, or the staging area for
   *  unsorted pages. */
  href: string
  voices: RescanVoice[]
}

interface VoiceIdentity {
  name: string
  key: string
  voice: number
  clef?: string
  /** The printed label of a shared part. */
  label?: string
  /** The part of a flex set (lib/flex-parts.ts). */
  part?: string
}

function voiceIdentity(value: unknown): VoiceIdentity | null {
  if (value == null || typeof value !== "object") return null
  if (!("name" in value) || typeof value.name !== "string" || value.name === "") return null
  const key = "key" in value && typeof value.key === "string" ? value.key : ""
  const voice = "voice" in value && typeof value.voice === "number" ? value.voice : 1
  const clef = "clef" in value && typeof value.clef === "string" && value.clef !== "" ? value.clef : undefined
  const label = "label" in value && typeof value.label === "string" && value.label !== "" ? value.label : undefined
  const part = "part" in value && typeof value.part === "string" && value.part !== "" ? value.part : undefined
  return { name: value.name, key, voice, clef, label, part }
}

/** Which voice line a page belongs to: its assigned voice, or what kind of
 *  page it is when it has none. */
function voiceOf(page: RescanSourcePage): { key: string; plain: string; withClef: string } {
  const id = page.pageCategory === "instrument" ? voiceIdentity(page.assignedInstrument) : null
  if (id) {
    const plain = sharedVoiceHeading(id)
    return {
      key: `voice:${voiceNameId(id)}`,
      plain,
      withClef: id.clef && !id.label ? headingWithPart(formatVoiceHeading(id.name, id.key, id.voice, id.clef), id.part) : plain,
    }
  }
  const label =
    page.pageCategory === "overview"
      ? "Oversikt"
      : page.pageCategory === "score"
        ? "Partitur"
        : page.pageCategory === "cover"
          ? "Forside"
          : "Uten stemme"
  return { key: `kind:${page.pageCategory ?? "none"}`, plain: label, withClef: label }
}

/**
 * One entry per set that has flagged pages, alphabetical by title (untitled
 * last), and in each set one line per voice with flagged pages, in the order
 * the voices' first pages come in the set.
 */
export function groupRescanPages(pages: readonly RescanSourcePage[]): RescanSet[] {
  const bySet = new Map<string, RescanSourcePage[]>()
  for (const p of pages) bySet.set(p.noteSetId, [...(bySet.get(p.noteSetId) ?? []), p])

  const sets: RescanSet[] = []
  for (const [noteSetId, setPages] of bySet) {
    if (!setPages.some((p) => p.rescanRequestedAt != null)) continue
    const ordered = [...setPages].sort((a, b) => a.sortOrder - b.sortOrder)
    const voices = ordered.map((p) => ({ page: p, voice: voiceOf(p) }))

    // A plain name two voices share gets its clef, as on the set's page.
    const keysByPlain = new Map<string, Set<string>>()
    for (const { voice } of voices) {
      keysByPlain.set(voice.plain, new Set([...(keysByPlain.get(voice.plain) ?? []), voice.key]))
    }

    const lines = new Map<string, RescanVoice>()
    const totals = new Map<string, number>()
    for (const { page, voice } of voices) {
      totals.set(voice.key, (totals.get(voice.key) ?? 0) + 1)
      if (page.rescanRequestedAt == null) continue
      const existing = lines.get(voice.key)
      const label = (keysByPlain.get(voice.plain)?.size ?? 0) > 1 ? voice.withClef : voice.plain
      if (!existing) {
        lines.set(voice.key, {
          key: voice.key,
          label,
          pages: [{ id: page.id, updatedAt: page.updatedAt }],
          totalPages: 0,
          requestedAt: page.rescanRequestedAt,
          requestedBy: page.rescanRequestedBy,
        })
        continue
      }
      const earlier = page.rescanRequestedAt < existing.requestedAt
      lines.set(voice.key, {
        ...existing,
        pages: [...existing.pages, { id: page.id, updatedAt: page.updatedAt }],
        requestedAt: earlier ? page.rescanRequestedAt : existing.requestedAt,
        requestedBy: earlier ? page.rescanRequestedBy : existing.requestedBy,
      })
    }

    sets.push({
      noteSetId,
      title: setPages[0]?.noteSetTitle ?? null,
      href: `/notesett/${noteSetId}`,
      voices: [...lines.values()].map((v) => ({ ...v, totalPages: totals.get(v.key) ?? v.pages.length })),
    })
  }

  return sets.sort((a, b) => {
    if (a.title == null || b.title == null) return a.title == null ? (b.title == null ? 0 : 1) : -1
    return a.title.localeCompare(b.title, "nb")
  })
}

/** "Alle 3 sider", "1 av 3 sider", "1 side": how much of a voice to scan. */
export function rescanPagesText(flagged: number, total: number): string {
  if (total <= 1) return "1 side"
  if (flagged >= total) return `Alle ${total} sider`
  return `${flagged} av ${total} sider`
}
