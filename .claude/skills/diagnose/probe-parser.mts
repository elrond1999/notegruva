/**
 * Probe the parser and batch grouping with made-up text: no database, no OCR.
 *
 *   npx tsx .claude/skills/diagnose/probe-parser.mts label "Horn 1 F" "Trumpet 2-3"
 *   npx tsx .claude/skills/diagnose/probe-parser.mts page "JINGLE BELLS@60|Flute" "(Fl.)|Cl. 1"
 *   npx tsx .claude/skills/diagnose/probe-parser.mts title "Largo" "Trumpet Tune"
 *   npx tsx .claude/skills/diagnose/probe-parser.mts group "-|-|-; C:Loch Lomond|P:Loch Lomond|-"
 *
 * label  one line each: the instrument, key, voice, clef and page number the
 *        parser reads, and the voice slot (the bucket voice-dedupe compares
 *        scans in). Two labels with the same slot are treated as one part.
 * page   a whole page. First argument: the header lines, top to bottom,
 *        separated by "|". Second (optional): text inside the music, which
 *        only the unfiltered OCR (`rawLines`) holds. "text@60" sets a line's
 *        height (default 30 in the header, 14 in the music); the title pass
 *        picks the tallest line. Prints page type, title and the page's voice.
 *        The header lines sit right under each other at the top of the page
 *        (as a printed label block does, so stacked names read as one shared
 *        part); the music lines are spread over the rest of the page.
 * title  what batch grouping makes of a page title (`usableTitle`): the
 *        normalized title, or null when it does not count as one.
 * group  `groupPages` on a batch. Files separated by ";", pages by "|":
 *          -          a part page with no title
 *          P:Title    a part page reading that title
 *          C:Title    a cover with a credit (a title page)
 *          c:Title    a cover without a credit (counts as a part page)
 *          O:Title    an overview page
 *        A page can end in "~Arranger Name" and "#BDM00030" (a footer
 *        catalog number). `--hint "Title"` is the batch's title hint (an
 *        email subject). Earlier batches' unsorted pages are fed in first in
 *        production, so put them first here too.
 *
 * Reads the parser and core from source, so an edit shows without a build.
 * The page's voice and the slot come from core and the web app; when their
 * built dependencies are missing they are left out and a note says so.
 */
import { matchInstruments, parse } from "../../../packages/parser/src/index.js"
import type { InstrumentEntry } from "../../../packages/parser/src/index.js"
import { groupPages, usableTitle } from "../../../packages/core/src/pipeline/group-pages.js"
import type { DocumentEvidence, PageEvidence } from "../../../packages/core/src/pipeline/group-pages.js"

type SlotFn = (inst: InstrumentEntry) => string
type PickFn = (instruments: InstrumentEntry[]) => InstrumentEntry | undefined

async function loadSlot(): Promise<SlotFn | null> {
  try {
    const mod: { voiceSlot: SlotFn } = await import("../../../apps/web/src/lib/voice-slot.ts")
    return mod.voiceSlot
  } catch {
    return null
  }
}

async function loadPick(): Promise<PickFn | null> {
  try {
    const mod: { pickPageInstrument: PickFn } = await import(
      "../../../packages/core/src/pipeline/stages/analyze-stage.js"
    )
    return mod.pickPageInstrument
  } catch {
    return null
  }
}

function describe(e: InstrumentEntry): string {
  const key = e.key ? ` [${e.key}]` : ""
  const clef = e.clef ? ` clef=${e.clef}` : ""
  const page = e.pageIndex !== undefined ? ` page=${e.pageIndex}` : ""
  return `${e.name}${key} v${e.voice}${clef}${page}`
}

async function probeLabels(labels: string[]): Promise<void> {
  const slot = await loadSlot()
  if (!slot) console.log("(no slot column: build the packages first, `pnpm -r build`)")
  const width = Math.max(...labels.map((l) => l.length), 10)
  for (const label of labels) {
    const { entries } = matchInstruments([label])
    const read = entries.length === 0 ? "(no instrument)" : entries.map(describe).join(" + ")
    const slots = slot && entries.length > 0 ? `   slot ${entries.map(slot).join(" + ")}` : ""
    console.log(`${label.padEnd(width)}  ->  ${read}${slots}`)
  }
}

interface ProbeLine {
  text: string
  height: number
}

function parseLines(spec: string | undefined, defaultHeight: number): ProbeLine[] {
  if (!spec) return []
  return spec
    .split("|")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      const m = /^(.*)@(\d+)$/.exec(part)
      return m ? { text: m[1].trim(), height: Number(m[2]) } : { text: part, height: defaultHeight }
    })
}

async function probePage(headerSpec: string, musicSpec: string | undefined): Promise<void> {
  const header = parseLines(headerSpec, 30)
  const music = parseLines(musicSpec, 14)
  const all = [...header, ...music]
  // Header lines 2% of the page apart from the top, as on a printed part;
  // music lines spread from 25% down. No x positions: every line counts as
  // one column, so a made-up title above a label is told apart by its height.
  const y = (i: number) =>
    i < header.length ? 0.04 + i * 0.02 : 0.25 + ((i - header.length + 1) * 0.7) / (music.length + 1)
  const PAGE_HEIGHT = 2000
  const geometry = (lines: ProbeLine[]) => ({
    centerX: lines.map(() => undefined),
    centerY: lines.map((_, i) => y(i) * PAGE_HEIGHT),
    heights: lines.map((l) => l.height),
  })
  const result = parse(
    header.map((l) => l.text).join("\n"),
    header.map((l) => l.height),
    header.map((_, i) => y(i)),
    {
      text: all.map((l) => l.text).join("\n"),
      lineHeights: all.map((l) => l.height),
      lineYPositions: all.map((_, i) => y(i)),
      geometry: geometry(all),
    },
    undefined,
    geometry(header),
  )
  const pick = await loadPick()
  const voice = pick ? pick(result.instruments) : result.instruments[0]
  console.log(`lines        ${all.map((l) => l.text).join(" | ")}`)
  console.log(`page type    ${result.pageType ?? "(none)"}`)
  console.log(`title        ${JSON.stringify(result.title)}  (grouping reads it as ${JSON.stringify(usableTitle(result.title))})`)
  // Analyze stores a voice only on a page it calls an instrument page.
  const stored = !voice || result.pageType === "instrument" ? "" : `  (not stored: the page is "${result.pageType}", not an instrument page)`
  console.log(`page voice   ${voice ? describe(voice) : "(none)"}${stored}${pick ? "" : "  (first entry: core's dependencies are not built)"}`)
  console.log(`all matches  ${result.instruments.map(describe).join(", ") || "(none)"}`)
  const { arrangers, composers } = result.credits
  if (arrangers.length + composers.length > 0) {
    console.log(`credits      composers ${JSON.stringify(composers)} arrangers ${JSON.stringify(arrangers)}`)
  }
}

function probeTitles(titles: string[]): void {
  const width = Math.max(...titles.map((t) => t.length), 10)
  for (const title of titles) console.log(`${title.padEnd(width)}  ->  ${JSON.stringify(usableTitle(title))}`)
}

function parsePage(spec: string, id: string): PageEvidence {
  let rest = spec.trim()
  const fingerprints: string[] = []
  const hash = rest.lastIndexOf("#")
  if (hash >= 0) {
    const print = rest.slice(hash + 1).trim()
    fingerprints.push(print.includes(":") ? print : `cat:${print}`)
    rest = rest.slice(0, hash).trim()
  }
  const arrangers: string[] = []
  const tilde = rest.lastIndexOf("~")
  if (tilde >= 0) {
    arrangers.push(rest.slice(tilde + 1).trim())
    rest = rest.slice(0, tilde).trim()
  }
  const m = /^([PCcO]):(.*)$/.exec(rest)
  const kind = m ? m[1] : "P"
  const title = m ? m[2].trim() : rest === "-" ? "" : rest
  return {
    id,
    title,
    pageType: kind === "O" ? "overview" : kind === "P" ? "instrument" : "cover",
    arrangers,
    credited: kind === "C" || arrangers.length > 0,
    fingerprints,
  }
}

function probeGroups(spec: string, hint: string | null): void {
  const docs: DocumentEvidence[] = spec.split(";").map((docSpec, d) => ({
    id: `file${d + 1}`,
    pages: docSpec
      .split("|")
      .filter((p) => p.trim().length > 0)
      .map((pageSpec, p) => parsePage(pageSpec, `f${d + 1}p${p + 1}`)),
  }))
  for (const group of groupPages(docs, { titleHint: hint })) {
    console.log(
      `title ${JSON.stringify(group.title)}  unsure ${group.unsure ?? "no"}  pages [${group.pageIds.join(", ")}]` +
        (group.titles.length > 1 ? `  all titles ${JSON.stringify(group.titles)}` : ""),
    )
  }
}

const [verb, ...args] = process.argv.slice(2)
if (verb === "label" && args.length > 0) {
  await probeLabels(args)
} else if (verb === "page" && args.length > 0) {
  await probePage(args[0], args[1])
} else if (verb === "title" && args.length > 0) {
  probeTitles(args)
} else if (verb === "group" && args.length > 0) {
  const hintAt = args.indexOf("--hint")
  probeGroups(args[0], hintAt >= 0 ? (args[hintAt + 1] ?? null) : null)
} else {
  console.error(
    [
      "usage: npx tsx .claude/skills/diagnose/probe-parser.mts <verb> ...",
      '  label "<label>" ...                      what the parser reads from one line',
      '  page "<header|lines>" ["<music|lines>"]  a whole page: type, title, voice',
      '  title "<title>" ...                      does grouping count it as a title',
      '  group "<file>; <file>" [--hint "<t>"]    pages: - | P:T | C:T | c:T | O:T  [~arranger] [#catalog]',
    ].join("\n"),
  )
  process.exit(2)
}
