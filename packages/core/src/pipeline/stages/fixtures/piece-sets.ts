import type { InstrumentGroupKey } from "@notegruva/parser"
import { getInstrumentGroup } from "@notegruva/parser"
import type { PieceClusterPageInput } from "../piece-cluster-stage.js"

/**
 * Page sets for the piece-cluster stage tests, shaped like what
 * `run-analyze.ts` feeds it: one row per page with the parser's title and
 * arrangers, the assigned voice slot, the OCR text and a dHash. The pages
 * are synthetic, modelled on real band sets (the voices, the per-piece
 * copyright footer, the title repeated in every part header), so the tests
 * are about the clustering rules, not about OCR.
 *
 * Each builder takes an id prefix and the sort order to start at, so two
 * sets can be concatenated into one "scan", page order kept.
 */

export interface PieceSet {
  /** The set's title as its pages print it. */
  title: string
  pages: PieceClusterPageInput[]
}

interface Voice {
  name: string
  key: string
  voice: number
  /** The label as the part header prints it. */
  label: string
}

interface SetSpec {
  title: string
  arranger: string
  footer: string
  /** A cover page first, with the title and credits. */
  cover: boolean
  /** An overview page after the cover. */
  overview: boolean
  /** The title printed in every part header. "" for parts without one. */
  partTitle: string
  /** Whether the part headers print the arranger credit. */
  partCredit: boolean
  voices: Voice[]
}

/** A deterministic 64-bit hash from a seed, as 16 hex chars. Pages of one
 *  set get hashes far apart; a rescan flips a few bits of its original. */
export function fakeHash(seed: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < seed.length; i++) {
    h1 = Math.imul(h1 ^ seed.charCodeAt(i), 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ seed.charCodeAt(i), 0x9e3779b1) >>> 0
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")
}

/** The hash a second scan of the same sheet would get: `bits` bits flipped. */
export function rescanHash(hash: string, bits = 3): string {
  const value = BigInt(`0x${hash}`)
  let flipped = value
  for (let i = 0; i < bits; i++) flipped ^= 1n << BigInt(i * 7)
  return flipped.toString(16).padStart(16, "0")
}

function slotOf(v: Voice): string {
  return `${v.name}|${v.key}|${v.voice}`
}

function groupOf(v: Voice): InstrumentGroupKey {
  return getInstrumentGroup(v.name)
}

function buildSet(spec: SetSpec, prefix: string, startOrder: number): PieceSet {
  const pages: PieceClusterPageInput[] = []
  let order = startOrder
  const push = (page: Omit<PieceClusterPageInput, "sortOrder" | "fileId">, id: string) => {
    pages.push({ fileId: `${prefix}-${id}`, sortOrder: order++, ...page })
  }
  if (spec.cover) {
    push(
      {
        title: spec.title,
        pageType: "cover",
        arrangers: [spec.arranger],
        slot: null,
        ocrText: `${spec.title}\nConcert Band\nArranged by ${spec.arranger}\n${spec.footer}`,
        imageHash: fakeHash(`${prefix}-cover`),
      },
      "cover",
    )
  }
  if (spec.overview) {
    push(
      {
        title: spec.title,
        pageType: "overview",
        arrangers: [spec.arranger],
        slot: null,
        ocrText: `${spec.title}\nInstrumentation\n${spec.voices.map((v) => v.label).join("\n")}\n${spec.footer}`,
        imageHash: fakeHash(`${prefix}-overview`),
      },
      "overview",
    )
  }
  spec.voices.forEach((v, i) => {
    push(
      {
        title: spec.partTitle,
        pageType: "instrument",
        arrangers: spec.partCredit ? [spec.arranger] : [],
        slot: slotOf(v),
        group: groupOf(v),
        ocrText: [spec.partTitle, v.label, spec.partCredit ? `arr. ${spec.arranger}` : "", `Allegro ${40 + i * 7} bars`, spec.footer]
          .filter((line) => line.length > 0)
          .join("\n"),
        imageHash: fakeHash(`${prefix}-${v.label}`),
      },
      `part-${i + 1}`,
    )
  })
  return { title: spec.title, pages }
}

const BAND_VOICES: Voice[] = [
  { name: "flute", key: "", voice: 1, label: "Flute" },
  { name: "oboe", key: "", voice: 1, label: "Oboe" },
  { name: "clarinet", key: "Bb", voice: 1, label: "1st Bb Clarinet" },
  { name: "clarinet", key: "Bb", voice: 2, label: "2nd Bb Clarinet" },
  { name: "alto saxophone", key: "Eb", voice: 1, label: "Eb Alto Saxophone" },
  { name: "trumpet", key: "Bb", voice: 1, label: "1st Bb Trumpet" },
  { name: "trumpet", key: "Bb", voice: 2, label: "2nd Bb Trumpet" },
  { name: "horn", key: "F", voice: 1, label: "F Horn" },
  { name: "trombone", key: "", voice: 1, label: "Trombone" },
  { name: "euphonium", key: "", voice: 1, label: "Euphonium" },
  { name: "tuba", key: "", voice: 1, label: "Tuba" },
  { name: "percussion", key: "", voice: 1, label: "Percussion" },
]

/** A full band set: cover, overview, twelve parts printing the title. */
export function lochLomond(prefix = "ll", startOrder = 0): PieceSet {
  return buildSet(
    {
      title: "Loch Lomond",
      arranger: "Ralph Ford",
      footer: "© 2003 Belwin-Mills Publishing Corp.",
      cover: true,
      overview: true,
      partTitle: "Loch Lomond",
      partCredit: true,
      voices: BAND_VOICES,
    },
    prefix,
    startOrder,
  )
}

/** A shorter set from another publisher: cover, no overview, ten parts. */
export function highlandCathedral(prefix = "hc", startOrder = 0): PieceSet {
  return buildSet(
    {
      title: "Highland Cathedral",
      arranger: "Michael Korb",
      footer: "Copyright 1992 Edition Roma, Hamburg",
      cover: true,
      overview: false,
      partTitle: "Highland Cathedral",
      partCredit: true,
      voices: BAND_VOICES.slice(0, 10),
    },
    prefix,
    startOrder,
  )
}

/** Like `lochLomond`, but the part headers print no readable title (a
 *  decorative font OCR cannot read) and there is no cover: a batch of bare
 *  part pages. The credit line still reads, as it does on real scans. */
export function untitledParts(prefix = "up", startOrder = 0, voices = BAND_VOICES, arranger = "Ralph Ford"): PieceSet {
  return buildSet(
    {
      title: "",
      arranger,
      footer: `© ${prefix} Music Press`,
      cover: false,
      overview: false,
      partTitle: "",
      partCredit: true,
      voices,
    },
    prefix,
    startOrder,
  )
}

/**
 * A Christmas Suite (Kjos): a suite of carols, each part page stacking
 * several movements. Most part headers print the suite title, some the
 * series name as well, and one page's largest line is a movement title. One
 * arranger, one footer, every voice once. Must stay one piece.
 */
export function christmasSuite(prefix = "cs", startOrder = 0): PieceSet {
  const set = buildSet(
    {
      title: "A CHRISTMAS SUITE",
      arranger: "James Curnow",
      footer: "© 1996 Neil A. Kjos Music Company",
      cover: true,
      overview: true,
      partTitle: "A CHRISTMAS SUITE",
      partCredit: true,
      voices: BAND_VOICES,
    },
    prefix,
    startOrder,
  )
  const pages = set.pages.map((page, i) => {
    if (page.pageType !== "instrument") return page
    const partIndex = i - 2
    if (partIndex % 4 === 1) {
      return { ...page, title: "LEARNING CONCEPTS-A CHRISTMAS SUITE" }
    }
    if (partIndex === 6) {
      return { ...page, title: "Christmas Eve Canon", arrangers: [] }
    }
    return page
  })
  return { ...set, pages }
}

/**
 * The set with every part on two sheets, the way most real parts come: the
 * second page prints the voice and a page number OCR does not read as one
 * (no `pageIndex`), no title and no credit, and its own dHash. With
 * `firstPageTitles`, the first pages' titles cycle through the list instead
 * of what the set prints (OCR noise around or instead of the title).
 */
export function withSecondPages(set: PieceSet, firstPageTitles?: string[]): PieceSet {
  let partIndex = 0
  const pages = set.pages.flatMap((page): PieceClusterPageInput[] => {
    if (page.pageType !== "instrument") return [page]
    const label = page.ocrText.split("\n")[0] ?? ""
    const first = firstPageTitles ? { ...page, title: firstPageTitles[partIndex % firstPageTitles.length] } : page
    partIndex++
    return [
      first,
      {
        fileId: `${page.fileId}-p2`,
        sortOrder: page.sortOrder,
        createdAtMs: 1,
        title: "",
        pageType: "instrument",
        arrangers: [],
        slot: page.slot,
        ...(page.group ? { group: page.group } : {}),
        ocrText: `${label}\n-2-\nAllegro ${90 + partIndex} bars\n${page.ocrText.split("\n").at(-1) ?? ""}`,
        imageHash: fakeHash(`${page.fileId}-p2`),
      },
    ]
  })
  return { ...set, pages }
}

/** Second scans of some pages, appended at the end of the set the way a
 *  scanner session leaves them, with the dHash a few bits off. */
export function withRescans(set: PieceSet, every = 3): PieceSet {
  const last = set.pages[set.pages.length - 1]
  const rescans = set.pages
    .filter((page, i) => page.pageType === "instrument" && i % every === 0)
    .map((page, i) => ({
      ...page,
      fileId: `${page.fileId}-rescan`,
      sortOrder: last.sortOrder + 1 + i,
      imageHash: page.imageHash ? rescanHash(page.imageHash) : undefined,
    }))
  return { ...set, pages: [...set.pages, ...rescans] }
}

/** One scan holding the sets one after the other. */
export function concat(...sets: PieceSet[]): PieceClusterPageInput[] {
  return sets.flatMap((s) => s.pages)
}

/** What the parser reads as the "title" of a full score's inner pages: the
 *  largest line, which is notation or a staff label. From Sòlas ané and
 *  Rail riffs in production (2026-11-17). */
export const SCORE_NOISE_TITLES = ["Pice.", "fr", "Play", "o mip", "20 mf", "58 mf 59", "s P", "ff p Sf", "T5 n00", "Hns. 2 1 5", "per MIt.", "Cls. e"]

/**
 * The set with its full score scanned page by page after the cover and the
 * overview: `pages` score pages, the first printing the set's title, the rest
 * reading `SCORE_NOISE_TITLES` as their title. Every score page repeats the
 * staff labels down its left margin; only the first prints the set's
 * copyright footer, as on the real scores. The pages after it keep their order, shifted by the score's length.
 */
export function withScore(set: PieceSet, pages = 12): PieceSet {
  const footer = set.pages[0]?.ocrText.split("\n").at(-1) ?? ""
  const labels = ["Fl.", "Ob.", "Cl. 1", "Cl. 2", "A. Sx.", "Tpt. 1", "Tpt. 2", "Hn.", "Tbn.", "Euph.", "Tuba", "Perc."]
  const at = set.pages.findIndex((page) => page.pageType === "instrument")
  const start = set.pages[at]?.sortOrder ?? 0
  const prefix = set.pages[0]?.fileId.split("-")[0] ?? "s"
  const score: PieceClusterPageInput[] = Array.from({ length: pages }, (_, i) => ({
    fileId: `${prefix}-score-${i + 1}`,
    sortOrder: start + i,
    title: i === 0 ? set.title : SCORE_NOISE_TITLES[(i - 1) % SCORE_NOISE_TITLES.length],
    pageType: "score",
    arrangers: [],
    slot: null,
    ocrText: [i === 0 ? set.title : SCORE_NOISE_TITLES[(i - 1) % SCORE_NOISE_TITLES.length], ...labels, `${i * 8 + 1}`, i === 0 ? footer : ""]
      .filter((line) => line.length > 0)
      .join("\n"),
    imageHash: fakeHash(`${prefix}-score-${i + 1}`),
  }))
  const shifted = set.pages.slice(at).map((page) => ({ ...page, sortOrder: page.sortOrder + pages }))
  return { ...set, pages: [...set.pages.slice(0, at), ...score, ...shifted] }
}
