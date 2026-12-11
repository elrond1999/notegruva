import { flexPartNumber, type FlexPart } from "@notegruva/parser"

/** A page with the voice analysis gave it. */
interface VoicePage {
  fileId: string
  instrument: string
  key: string
  voice: number
  clef?: string
  pageType: string | null
}

/** What the parser read on a page, duplicates included. */
export interface FlexReading {
  /** The part printed in the page's header. */
  part?: FlexPart
  /** How many parts a flex score or a series' info sheet names. */
  partCount?: number
}

export interface FlexResult<P> {
  pages: Array<P & { part?: FlexPart; partCount?: number }>
  isFlex: boolean
}

const voiceOf = (p: VoicePage): string => [p.instrument, p.key, p.voice, p.clef ?? ""].join("|")

/**
 * Put the part of each sheet on its voice when the set is flexible music
 * (docs/spec/processing-pipeline.md, *Flex sets*).
 *
 * A set is one when at least half of its voices print a part, and it has two
 * different part numbers, or one and a page that lists the parts. Any other
 * set gets its pages back as they are: a stray "3 in C" says nothing.
 *
 * A later page that leaves the number out gets its part in the web app, once
 * the pages' keys are settled (`missingPageParts` in lib/flex-parts.ts).
 */
export function applyFlexParts<P extends VoicePage>(
  pages: P[],
  readings: ReadonlyMap<string, FlexReading>,
): FlexResult<P> {
  const voicePages = pages.filter((p) => p.pageType === "instrument" && p.instrument)
  const partsOfVoice = new Map<string, Set<FlexPart>>()
  for (const page of voicePages) {
    const parts = partsOfVoice.get(voiceOf(page)) ?? new Set<FlexPart>()
    const part = readings.get(page.fileId)?.part
    if (part) parts.add(part)
    partsOfVoice.set(voiceOf(page), parts)
  }

  const numbers = new Set([...partsOfVoice.values()].flatMap((parts) => [...parts].map(flexPartNumber)))
  numbers.delete(undefined)
  const listed = [...readings.values()].some((r) => r.partCount)
  const withPart = [...partsOfVoice.values()].filter((parts) => parts.size > 0).length
  const isFlex = (numbers.size >= 2 || (numbers.size === 1 && listed)) && withPart * 2 >= partsOfVoice.size
  if (!isFlex) return { pages, isFlex }

  return {
    pages: pages.map((page) => {
      const reading = readings.get(page.fileId)
      const part = page.pageType === "instrument" && page.instrument ? reading?.part : undefined
      const partCount = reading?.partCount
      return { ...page, ...(part ? { part } : {}), ...(partCount ? { partCount } : {}) }
    }),
    isFlex,
  }
}
