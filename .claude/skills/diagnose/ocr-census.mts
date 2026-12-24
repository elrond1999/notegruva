/**
 * Run today's parser and grouping over the stored OCR of EVERY page in the
 * database, and count what they make of it. One export, then no more
 * database: use it to size a suspected weakness ("how often does a label name
 * two instruments?"), to see what a parser change would do to all pages, and
 * to check that pages sit in the right note set.
 *
 *   npx tsx .claude/skills/diagnose/ocr-census.mts sql            # prints the two export queries
 *   .claude/skills/diagnose/prod-sql.sh --csv "<pages query>"   > <dir>/pages.csv
 *   .claude/skills/diagnose/prod-sql.sh --csv "<batches query>" > <dir>/batch-pages.csv
 *   npx tsx .claude/skills/diagnose/ocr-census.mts pages   <dir>/pages.csv
 *   npx tsx .claude/skills/diagnose/ocr-census.mts batches <dir>/pages.csv <dir>/batch-pages.csv
 *   npx tsx .claude/skills/diagnose/ocr-census.mts marks   <dir>/pages.csv
 *   .claude/skills/diagnose/prod-sql.sh --csv "<holders query>" > <dir>/holders.csv
 *   npx tsx .claude/skills/diagnose/ocr-census.mts suggestions <dir>/pages.csv <dir>/holders.csv
 *
 * Put <dir> in the scratchpad: pages.csv holds the OCR text of every page
 * (5 MB for 900 pages), store watermarks with buyers' names included.
 *
 * pages    per set and in total: the page type and voice the parser gives now,
 *          pages with no voice (with their top lines), stored voice against
 *          voice now, what changes when only the top of the page may name the
 *          part, every line read as an instrument below the top of the page,
 *          labels with a key that was not read, two numbers, two instruments,
 *          odd keys, long lines, top-of-page lines one or two letters from an
 *          instrument name, and the page titles as grouping sees them.
 * batches  replays each batch through `groupPages` as it is now and shows, per
 *          group, which note sets its pages sit in today, plus the footer
 *          catalog numbers per set (a foreign one is a page in the wrong set).
 *          Each batch is replayed alone: earlier batches' unsorted pages are
 *          not fed in first, as production does.
 *
 * marks    where the lightbox's arrowhead would point on every part page
 *          (`printedNameLine`, apps/web/src/lib/printed-name.ts): how many
 *          pages have OCR lines with a real place, how many get a mark and by
 *          which rule, how far down the page and on which side, and the lists
 *          to read by eye: pages with placed lines and no mark, marks picked
 *          by the "top" rule (the page prints another name than its voice),
 *          marks below the top 30 % and marks on the right.
 *
 * suggestions  what the staging area's suggestions (`suggestSetsForStagedPages`,
 *          `clusterStagedPages` in core's staging-match.ts) make of the pages
 *          waiting now: which set each may belong to, and the title and
 *          catalog groups the rest fall into. Then the same rule over every
 *          page that sits in a set, as if it waited (leave one out): how
 *          often it names the page's own set, another set (a stray page, or
 *          a wrong suggestion), or none.
 *
 * The parser is read from source. It gives the parser's own page type, before
 * the analyze stage's visual rules (a cover by its look, one cover per set),
 * and no key consensus, so "stored" and "now" differ for those reasons too.
 * A replay of one set through the whole analyze stage is replay-analyze.mts.
 */
import { readFileSync } from "node:fs"
import {
  footerFingerprints,
  marginFingerprints,
  getCanonicalInstrumentNames,
  matchInstruments,
  parse,
} from "../../../packages/parser/src/index.js"
import type { Clef, InstrumentEntry } from "../../../packages/parser/src/index.js"
import { groupPages, hasAnyCredit, usableTitle } from "../../../packages/core/src/pipeline/group-pages.js"
import { nameSide, printedNameLine } from "../../../apps/web/src/lib/printed-name.js"
import type { PageEvidence } from "../../../packages/core/src/pipeline/group-pages.js"
import { clusterStagedPages, suggestSetsForStagedPages } from "../../../packages/core/src/pipeline/staging-match.js"
import type { StagedPageEvidence, SuggestableSet } from "../../../packages/core/src/pipeline/staging-match.js"

const PAGES_SQL = `select jsonb_build_object('id', f.id, 'set', f.note_set_id, 'org', n.org_id, 'title', n.title, 'ingestTitle', n.ingest_title, 'arr', n.arranger, 'cat', f.page_category, 'inst', f.assigned_instrument, 'src', f.assigned_instrument_source, 'dupOf', f.duplicate_of_id, 'ign', f.ignored_at is not null, 'cut', f.scan_cut is not null, 'imageType', f.clean_analysis->>'imageType', 'pageHeight', (sr.result->>'pageHeight')::numeric, 'pageWidth', (sr.result->>'pageWidth')::numeric, 'detectedClef', sr.result->>'detectedClef', 'ocrText', sr.result->>'ocrText', 'lines', sr.result->'lines', 'rawLines', sr.result->'rawLines', 'marginLines', sr.result->'marginLines', 'imageHash', sr.result->>'imageHash') from files f join note_sets n on n.id = f.note_set_id join stage_runs sr on sr.file_id = f.id and sr.stage = 'extract' and sr.status = 'done' where f.status = 'done' order by f.note_set_id, f.created_at, f.sort_order`

/** The staging sets that are no note sets: holders of unsorted pages, and the
 *  staging sets of batches still arriving or being sorted. */
const HOLDERS_SQL = `select b.staging_note_set_id, b.status, b.unsorted_pages, coalesce(b.moved_from_note_set_id, '') moved_from from ingest_batches b`

const BATCHES_SQL = `select f.id, d.batch_id, b.channel, to_char(b.created_at,'MM-DD HH24:MI') batch_made, d.id doc, d.sort_start, f.sort_order, f.note_set_id, coalesce(b.title_hint,'') hint from files f join ingest_batch_documents d on d.id = f.batch_document_id join ingest_batches b on b.id = d.batch_id order by b.created_at, d.sort_start, f.sort_order`

interface OcrLine {
  text: string
  height: number
  centerY: number
  centerX?: number
}
interface StoredInstrument {
  name?: string
  key?: string
  voice?: number
  clef?: string
  pageIndex?: number
}
interface Page {
  /** Missing in exports made before 2026-12-24. */
  marginLines?: Parameters<typeof marginFingerprints>[0] | null
  id: string
  set: string
  /** Missing in exports made before 2026-11-17. */
  org?: string
  ingestTitle?: string | null
  arr?: string[] | null
  title: string | null
  cat: string | null
  inst: StoredInstrument | null
  src: string | null
  dupOf: string | null
  ign: boolean
  cut: boolean
  imageType: string | null
  pageHeight: number | null
  /** Missing in exports made before 2026-11-13. */
  pageWidth?: number | null
  detectedClef: Clef | null
  ocrText: string | null
  lines: OcrLine[] | null
  rawLines: OcrLine[] | null
}

type Pick = (instruments: InstrumentEntry[]) => InstrumentEntry | undefined

/** Core's pick of the page's voice; the first entry when core's built
 *  dependencies are missing (`pnpm -r build`). */
async function loadPick(): Promise<Pick> {
  try {
    const mod: { pickPageInstrument: Pick } = await import(
      "../../../packages/core/src/pipeline/stages/analyze-stage.js"
    )
    return mod.pickPageInstrument
  } catch {
    console.log("(core's dependencies are not built: the page voice is the first entry, percussion pages may differ)")
    return (instruments) => instruments[0]
  }
}

function loadPages(path: string): Page[] {
  // One jsonb column in psql's csv: a quoted field with doubled quotes.
  return readFileSync(path, "utf8")
    .split("\n")
    .slice(1)
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l.startsWith('"') ? l.slice(1, -1).replace(/""/g, '"') : l) as Page)
}

const stripTokens = (t: string) =>
  t.replace(/\[(treble|bass|c|percussion)-clef\]/gi, "").replace(/\[key:[A-Ga-g][b#]?\]/g, "").replace(/ {2,}/g, " ").trim()
const geometry = (ls: OcrLine[]) => ({
  centerX: ls.map((l) => l.centerX),
  centerY: ls.map((l) => l.centerY),
  heights: ls.map((l) => l.height),
})
const fmt = (e: StoredInstrument | undefined | null): string =>
  e?.name
    ? `${e.name}${e.key ? `[${e.key}]` : ""} v${e.voice ?? 1}${e.clef ? ` ${e.clef}` : ""}${e.pageIndex !== undefined ? ` p${e.pageIndex}` : ""}`
    : "-"
const label = (p: Page) => (p.title ?? p.set).slice(0, 18)

/** Parse a page the way the parse stage does. `zone` keeps only the raw lines
 *  above that share of the page height as the source of part labels; `strip`
 *  drops symbol tokens as the analyze stage does (grouping does not). */
function parsePage(p: Page, opts: { zone?: number; strip?: boolean } = {}) {
  const lines = p.lines ?? []
  const ph = p.pageHeight ?? 0
  const zone = opts.zone
  const raw = (p.rawLines ?? []).filter((l) => zone === undefined || ph <= 0 || l.centerY / ph < zone)
  const text = p.ocrText ?? ""
  return parse(
    opts.strip === false ? text : stripTokens(text),
    lines.map((l) => l.height),
    ph > 0 ? lines.map((l) => l.centerY / ph) : undefined,
    p.rawLines
      ? {
          text: raw.map((l) => l.text).join("\n"),
          lineHeights: raw.map((l) => l.height),
          lineYPositions: ph > 0 ? raw.map((l) => l.centerY / ph) : undefined,
          geometry: geometry(raw),
        }
      : undefined,
    p.detectedClef ?? undefined,
    geometry(lines),
  )
}

function count<T>(items: T[], key: (item: T) => string): Array<[string, number]> {
  const counts = new Map<string, number>()
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
}

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = prev[0]
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = prev[j]
      prev[j] = a[i - 1] === b[j - 1] ? diagonal : 1 + Math.min(diagonal, above, prev[j - 1])
      diagonal = above
    }
  }
  return prev[b.length]
}

async function censusPages(path: string): Promise<void> {
  const pick = await loadPick()
  const pages = loadPages(path)
  const isActive = (p: Page) => !p.dupOf && !p.ign
  const say = (s = "") => console.log(s)
  say(`pages ${pages.length}: shown ${pages.filter(isActive).length}, duplicates ${pages.filter((p) => p.dupOf).length}, ignored ${pages.filter((p) => p.ign).length}; sets ${new Set(pages.map((p) => p.set)).size}`)

  const rows = pages.map((p) => {
    const whole = parsePage(p)
    const top = parsePage(p, { zone: 0.3 })
    const voice = pick(whole.instruments)
    const topVoice = pick(top.instruments)
    return {
      p,
      type: whole.pageType,
      voice: whole.pageType === "instrument" ? fmt(voice) : "-",
      names: [...new Set(whole.instruments.map((i) => i.name))],
      topType: top.pageType,
      topVoice: top.pageType === "instrument" ? fmt(topVoice) : "-",
      title: whole.title,
    }
  })
  const shown = rows.filter((r) => isActive(r.p))

  say("\n== A. Page type the parser gives now")
  say(`  all pages:   ${count(rows, (r) => r.type ?? "(none)").map(([k, v]) => `${k} ${v}`).join(", ")}`)
  say(`  shown pages: ${count(shown, (r) => r.type ?? "(none)").map(([k, v]) => `${k} ${v}`).join(", ")}`)

  say("\n== B. If only the top 30% of the page may name the part (text inside the music left out)")
  const zoneDiff = shown.filter((r) => r.voice !== r.topVoice)
  say(`  voice differs on ${zoneDiff.length} of ${shown.length} shown pages (${rows.filter((r) => r.voice !== r.topVoice).length} of ${rows.length} of all)`)
  for (const r of zoneDiff.slice(0, 30)) say(`    ${label(r.p)} | whole page: ${r.type} ${r.voice} | top only: ${r.topType} ${r.topVoice} | ${r.p.id}`)

  say("\n== C. Shown pages the parser calls overview or score (a part page here has a label naming 3+ instruments)")
  for (const r of shown.filter((r) => r.type === "overview" || r.type === "score")) {
    say(`  ${label(r.p)} | stored ${r.p.cat ?? "(none)"} | look ${r.p.imageType} | ${r.names.length} names: ${r.names.slice(0, 7).join(", ")}${r.names.length > 7 ? " ..." : ""} | ${r.p.id}`)
  }

  say("\n== D. Shown pages with no voice now")
  const noVoice = shown.filter((r) => r.voice === "-")
  for (const [k, v] of count(noVoice, (r) => `${label(r.p)}: ${r.type ?? "(none)"}`).sort()) say(`  ${k}: ${v}`)
  say("  the ones that are not overview or score, with their top lines:")
  for (const r of noVoice.filter((r) => r.type !== "overview" && r.type !== "score")) {
    const ph = r.p.pageHeight ?? 1
    const top = (r.p.rawLines ?? []).filter((l) => l.centerY / ph < 0.2).slice(0, 6).map((l) => l.text)
    say(`    ${label(r.p)} | ${r.type ?? "(none)"} | stored ${r.p.cat ?? "(none)"} | look ${r.p.imageType} | cut ${r.p.cut ? "yes" : "no"} | ${r.p.id} | ${JSON.stringify(top)}`)
  }

  say("\n== E. Stored voice against voice now (shown pages, not set by a person)")
  const auto = shown.filter((r) => r.p.src !== "manual")
  const changed = auto.filter((r) => (r.p.cat === "instrument" || r.p.inst ? fmt(r.p.inst) : "-") !== r.voice)
  say(`  same ${auto.length - changed.length}, different ${changed.length} (stored also holds key consensus, the visual rules and older parser versions)`)
  for (const r of changed) say(`    ${label(r.p)} | stored ${r.p.cat ?? "(none)"} ${fmt(r.p.inst)} | now ${r.type ?? "(none)"} ${r.voice} | ${r.p.id}`)
  const hidden = shown.filter((r) => r.p.inst?.name && r.p.cat !== "instrument")
  say(`  shown pages that store a voice but are not an instrument page (a person took them off a voice, analysis wrote it back): ${hidden.length}`)
  for (const r of hidden) say(`    ${label(r.p)} | stored ${r.p.cat ?? "(none)"} ${fmt(r.p.inst)} | ${r.p.id}`)

  // Line by line: every OCR line the parser reads as an instrument.
  interface Hit { text: string; zone: "top" | "music"; read: string; set: string; n: number; keyless: boolean }
  const hits = new Map<string, Hit>()
  const unmatchedTop = new Map<string, number>()
  for (const p of pages) {
    const ph = p.pageHeight ?? 0
    for (const l of p.rawLines ?? []) {
      const y = ph > 0 ? l.centerY / ph : 0
      const entries = matchInstruments([l.text]).entries
      if (entries.length === 0) {
        if (y < 0.15 && /[a-zæøå]{4}/i.test(l.text)) unmatchedTop.set(l.text, (unmatchedTop.get(l.text) ?? 0) + 1)
        continue
      }
      const zone = y < 0.2 ? "top" : "music"
      const hit = hits.get(`${zone}|${l.text}`)
      if (hit) hit.n++
      else hits.set(`${zone}|${l.text}`, { text: l.text, zone, read: entries.map(fmt).join(" + "), set: label(p), n: 1, keyless: entries.every((e) => !e.key) })
    }
  }
  const all = [...hits.values()]
  const list = (title: string, hs: Hit[], max = 40) => {
    say(`\n== ${title}: ${hs.length} distinct lines, ${hs.reduce((a, h) => a + h.n, 0)} occurrences`)
    for (const h of hs.sort((a, b) => b.n - a.n).slice(0, max)) say(`  ${String(h.n).padStart(3)}x ${JSON.stringify(h.text).padEnd(50)} -> ${h.read}   (${h.set})`)
  }
  list("F. Read as an instrument below the top 20% of the page (lists on overview pages, labels and cues in the music)", all.filter((h) => h.zone === "music"), 60)
  list("G. No key read although the line seems to name one", all.filter((h) => h.keyless && /(^|[^a-zæøå])(bb|b♭|eb|e♭|in [a-h]\b|i [a-h]b?\b)/i.test(h.text)))
  list("H. Two numbers on the line (combined part, page marker, copy count)", all.filter((h) => /\d\s*[-–/&,+]\s*\d|\b\d(st|nd|rd|th)?\s*(&|and|og)\s*\d/i.test(h.text)))
  list("I. Slash, dash or ampersand between words at the top of the page (two instruments or voices on a label)", all.filter((h) => h.zone === "top" && /[a-zæøå]\s*[/&-]\s*[a-zæøå]/i.test(h.text)))
  list("J. Keys G, D, C, Ab, Db (a clef glyph or stray letter read as a key?)", all.filter((h) => /\[(G|D|C|Ab|Db)\]/.test(h.read)))
  list("K. Lines of 5+ words at the top of the page read as an instrument (titles, prose, label glued to the title)", all.filter((h) => h.zone === "top" && h.text.trim().split(/\s+/).length >= 5))
  list('L. "Page N" running headers', all.filter((h) => /\bpage\s*\d/i.test(h.text)))

  const vocab = [...new Set([...getCanonicalInstrumentNames().filter((n) => n.length >= 5), "klarinett", "trompet", "kornett", "saksofon", "saxophone", "fløyte", "baryton", "eufonium", "slagverk", "althorn"])]
  const near: Array<{ text: string; n: number; like: string }> = []
  for (const [text, n] of unmatchedTop) {
    const words = text.toLowerCase().replace(/[^a-zæøå0-9 ]/g, " ").split(/\s+/).filter(Boolean)
    const grams = [...words, ...words.slice(0, -1).map((w, i) => `${w} ${words[i + 1]}`)].filter((g) => g.length >= 5)
    let best: { like: string; d: number } | null = null
    for (const g of grams) {
      for (const v of vocab) {
        if (Math.abs(g.length - v.length) > 2) continue
        const d = levenshtein(g, v)
        if (d >= 1 && d <= (v.length >= 8 ? 2 : 1) && (!best || d < best.d)) best = { like: v, d }
      }
    }
    if (best) near.push({ text, n, like: best.like })
  }
  say(`\n== M. Top-of-page lines with no instrument that are 1-2 letters from a name (misread or cut label): ${near.length} distinct, ${near.reduce((a, x) => a + x.n, 0)} occurrences`)
  for (const x of near.sort((a, b) => b.n - a.n).slice(0, 40)) say(`  ${String(x.n).padStart(3)}x ${JSON.stringify(x.text).padEnd(44)} ~ ${x.like}`)

  say("\n== N. Page titles as grouping sees them, per set (all pages)")
  for (const set of new Set(pages.map((p) => p.set))) {
    const rs = rows.filter((r) => r.p.set === set)
    const ranked = count(rs, (r) => usableTitle(r.title) ?? "(no usable title)")
    say(`  ${label(rs[0].p)} (${rs.length} pages): ${ranked.slice(0, 6).map(([t, n]) => `${JSON.stringify(t)} ${n}`).join(", ")}${ranked.length > 6 ? `, +${ranked.length - 6} more` : ""}`)
  }
}

function censusBatches(pagesPath: string, batchesPath: string): void {
  const pageById = new Map(loadPages(pagesPath).map((p) => [p.id, p]))
  const setLabel = new Map([...pageById.values()].map((p) => [p.set, label(p)]))
  // The evidence `parseStagingPages` builds (apps/web/src/lib/ingest-grouping.ts).
  const evidence = (id: string): PageEvidence => {
    const p = pageById.get(id)
    if (!p) return { id, title: "", pageType: null }
    const r = parsePage(p, { strip: false })
    return {
      id,
      title: r.title,
      pageType: r.pageType,
      arrangers: r.credits.arrangers,
      credited: hasAnyCredit(r.credits),
      fingerprints: [...footerFingerprints(p.rawLines ?? [], p.pageHeight ?? 0), ...marginFingerprints(p.marginLines ?? [])],
    }
  }
  const rows = readFileSync(batchesPath, "utf8").trim().split("\n").slice(1).map((l) => {
    const [id, batch, channel, made, doc, , sortOrder, set, ...hint] = l.split(",")
    return { id, batch, channel, made, doc, sortOrder: Number(sortOrder), set, hint: hint.join(",") }
  })
  let total = 0
  let withMajority = 0
  for (const batch of new Set(rows.map((r) => r.batch))) {
    const rs = rows.filter((r) => r.batch === batch)
    const docs = [...new Set(rs.map((r) => r.doc))].map((doc) => ({
      id: doc,
      pages: rs.filter((r) => r.doc === doc).sort((a, b) => a.sortOrder - b.sortOrder).map((r) => evidence(r.id)),
    }))
    const setOf = new Map(rs.map((r) => [r.id, setLabel.get(r.set) ?? r.set]))
    const all = docs.flatMap((d) => d.pages)
    const untitled = all.filter((p) => usableTitle(p.title) === null)
    const bare = untitled.filter((p) => (p.fingerprints ?? []).length === 0)
    const pct = (n: number) => `${Math.round((100 * n) / all.length)}%`
    console.log(`\n== batch ${batch.slice(0, 8)} ${rs[0].channel} ${rs[0].made}: ${all.length} pages in ${docs.length} files, now in: ${count(rs, (r) => setLabel.get(r.set) ?? r.set).map(([k, v]) => `${k} ${v}`).join(", ")}`)
    console.log(`   no usable title: ${untitled.length} (${pct(untitled.length)}); neither title nor footer, so placed by scan order: ${bare.length} (${pct(bare.length)})`)
    for (const g of groupPages(docs, { titleHint: rs[0].hint || null })) {
      const ranked = count(g.pageIds, (id) => setOf.get(id) ?? "?")
      total += g.pageIds.length
      withMajority += ranked[0][1]
      console.log(`   group ${JSON.stringify(g.title)}${g.unsure ? ` (${g.unsure}: stays unsorted)` : ""}: ${g.pageIds.length} pages -> ${ranked.map(([k, v]) => `${k} ${v}`).join(", ")}`)
    }
  }
  console.log(`\n== all batches: ${total} pages, ${total - withMajority} in a group that mostly holds another set`)
  console.log("\n== catalog numbers in each set's footers (a second one in a set may be a page from another piece)")
  for (const [set, name] of setLabel) {
    const prints = [...pageById.values()].filter((p) => p.set === set).flatMap((p) => footerFingerprints(p.rawLines ?? [], p.pageHeight ?? 0).filter((f) => f.startsWith("cat:")))
    console.log(`   ${name}: ${count(prints, (f) => f.slice(4)).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(", ") || "(none)"}`)
  }
}

/** Where the lightbox's arrowhead would point on every part page. */
function censusMarks(pagesPath: string) {
  const pages = loadPages(pagesPath).filter((p) => !p.dupOf && !p.ign && p.cat !== "cover" && p.cat !== "overview" && p.cat !== "score")
  const voiceOf = (p: Page) => (p.inst?.name ? `${p.inst.name} ${p.inst.voice ?? ""}`.trim() : "(no voice)")
  const placed = (p: Page) => [...(p.lines ?? []), ...(p.rawLines ?? [])].some((l) => typeof l.centerX === "number")
  const top2 = (p: Page) => [...(p.lines ?? [])].sort((x, y) => x.centerY - y.centerY).slice(0, 2).map((l) => l.text).join(" | ")
  const rows = pages.map((p) => ({ p, mark: printedNameLine({ extract: p, voice: p.inst?.name ? { name: p.inst.name, voice: p.inst.voice, label: (p.inst as { label?: string }).label } : null, category: p.cat }) }))
  // The lightbox takes the side from the drawn image's shape. The export has
  // no image, so the widest OCR line stands in for the page's width: a page
  // read only on its left half counts too many marks as "right" here.
  const onRight = (r: (typeof rows)[number]) =>
    r.mark != null && r.p.pageHeight != null && nameSide(r.mark, (r.p.pageWidth ?? 0) / r.p.pageHeight) === "right"
  const withPlace = rows.filter((r) => placed(r.p))
  const marked = rows.filter((r) => r.mark)
  const pct = (n: number, of: number) => (of > 0 ? `${Math.round((100 * n) / of)} %` : "-")
  console.log(`pages that are not a cover, an overview, a duplicate or ignored: ${rows.length}`)
  console.log(`  with OCR lines that have a real place (centerX): ${withPlace.length} (${pct(withPlace.length, rows.length)})`)
  console.log(`  with a mark: ${marked.length} (${pct(marked.length, rows.length)} of all, ${pct(marked.length, withPlace.length)} of those with placed lines)`)
  for (const by of ["voice", "instrument", "label", "top"] as const) {
    console.log(`    picked by "${by}": ${marked.filter((r) => r.mark?.by === by).length}`)
  }
  const bands = [0.1, 0.2, 0.3, 1.01]
  console.log("  how far down the page the mark is:")
  bands.forEach((end, i) => {
    const start = i === 0 ? 0 : bands[i - 1]
    const n = marked.filter((r) => r.mark && r.mark.yFrac >= start && r.mark.yFrac < end).length
    console.log(`    ${Math.round(start * 100)}-${Math.min(100, Math.round(end * 100))} %: ${n}`)
  })
  console.log(`  on the right side: ${marked.filter((r) => onRight(r)).length}`)
  const list = (title: string, items: typeof rows, line: (r: (typeof rows)[number]) => string, max = 40) => {
    console.log(`\n${title}: ${items.length}`)
    for (const r of items.slice(0, max)) console.log(`  ${r.p.id}  ${r.p.title ?? r.p.set}  filed: ${voiceOf(r.p)}  ${line(r)}`)
    if (items.length > max) console.log(`  ... ${items.length - max} more`)
  }
  list("placed lines but no mark (the reviewer gets no arrowhead)", withPlace.filter((r) => !r.mark), (r) => `top lines: ${top2(r.p)}`)
  list('picked by "top": the page prints another name than the voice it is filed under', marked.filter((r) => r.mark?.by === "top" && r.p.inst?.name), (r) => `prints: ${r.mark?.text}`)
  list("mark below the top 30 % (is that the part's name, or a name in the music?)", marked.filter((r) => (r.mark?.yFrac ?? 0) > 0.3), (r) => `at ${Math.round((r.mark?.yFrac ?? 0) * 100)} %: ${r.mark?.text}`)
  list("mark on the right", marked.filter((r) => onRight(r)), (r) => `at ${Math.round((r.mark?.yFrac ?? 0) * 100)} %: ${r.mark?.text}`)
}

/** The staging area's suggestions over the export (see the header). */
function censusSuggestions(pagesPath: string, holdersPath: string): void {
  const pages = loadPages(pagesPath)
  const rows = readFileSync(holdersPath, "utf8").trim().split("\n").slice(1).map((l) => {
    const [staging, status, unsorted, movedFrom] = l.split(",")
    return { staging, status, unsorted: Number(unsorted), movedFrom }
  })
  const holders = new Map(
    rows.filter((r) => r.status === "grouped" && r.unsorted > 0).map((r) => [r.staging, r.movedFrom || null]),
  )
  const notYet = new Set(rows.filter((r) => r.status !== "grouped").map((r) => r.staging))
  // What `readPageEvidence` builds (apps/web/src/lib/staged-page-evidence.ts).
  const evidence = (p: Page): StagedPageEvidence => {
    const r = parsePage(p, { strip: false })
    return {
      id: p.id,
      title: r.title,
      arrangers: r.credits.arrangers,
      fingerprints: [...footerFingerprints(p.rawLines ?? [], p.pageHeight ?? 0), ...marginFingerprints(p.marginLines ?? [])],
    }
  }
  const read = new Map(pages.map((p) => [p.id, evidence(p)]))
  const inSets = pages.filter((p) => !holders.has(p.set) && !notYet.has(p.set) && !p.ign)
  const sets = new Map<string, SuggestableSet & { org: string; name: string; pages: number }>()
  for (const p of inSets) {
    const set = sets.get(p.set) ?? {
      id: p.set,
      org: p.org ?? "",
      title: p.title ?? p.ingestTitle ?? null,
      name: label(p),
      arrangers: p.arr ?? [],
      printIds: [],
      pages: 0,
    }
    set.pages++
    for (const fp of read.get(p.id)?.fingerprints ?? []) {
      if ((fp.startsWith("cat:") || fp.startsWith("order:")) && !set.printIds.includes(fp)) set.printIds.push(fp)
    }
    sets.set(p.set, set)
  }
  const orgSets = (org: string | undefined) => [...sets.values()].filter((s) => (s.org || "") === (org ?? ""))
  const name = (id: string) => sets.get(id)?.name ?? id

  const waiting = pages.filter((p) => holders.has(p.set) && !(p.dupOf && pages.some((o) => o.id === p.dupOf)))
  console.log(`== waiting now: ${waiting.length} pages in ${holders.size} holders; ${sets.size} note sets`)
  const suggested = new Set<string>()
  for (const org of new Set(waiting.map((p) => p.org))) {
    const mine = waiting.filter((p) => p.org === org)
    const found = suggestSetsForStagedPages(
      mine.map((p) => read.get(p.id) ?? evidence(p)),
      orgSets(org),
      (pageId, setId) => holders.get(mine.find((p) => p.id === pageId)?.set ?? "") === setId,
    )
    for (const s of found) {
      suggested.add(s.pageId)
      const why = JSON.stringify(s.reason)
      console.log(`   ${s.pageId} -> ${s.setIds.map(name).join(" | ")} (${why})`)
    }
  }
  console.log(`   suggested for a set: ${suggested.size}`)
  const rest = waiting.filter((p) => !suggested.has(p.id)).map((p) => read.get(p.id) ?? evidence(p))
  for (const c of clusterStagedPages(rest)) {
    console.log(`   ${c.kind} ${c.kind === "title" ? `"${c.title}"` : c.kind === "catalog" ? c.catalog : ""}: ${c.pageIds.length}`)
  }

  console.log(`\n== leave one out: every page in a set, as if it waited`)
  let own = 0, other = 0, both = 0, none = 0
  const strays: string[] = []
  for (const p of inSets) {
    const e = read.get(p.id)
    if (!e) continue
    // The page's own set without this page: its catalog number counts only
    // when another page of the set prints it too.
    const candidates = orgSets(p.org).map((s) =>
      s.id === p.set
        ? {
            ...s,
            printIds: s.printIds.filter((fp) =>
              inSets.some((o) => o.set === s.id && o.id !== p.id && (read.get(o.id)?.fingerprints ?? []).includes(fp)),
            ),
          }
        : s,
    )
    const [found] = suggestSetsForStagedPages([e], candidates)
    const ids = found?.setIds ?? []
    const mine = ids.includes(p.set)
    const others = ids.filter((id) => id !== p.set)
    if (mine && others.length > 0) both++
    else if (mine) own++
    else if (others.length > 0) other++
    else none++
    if (others.length > 0) strays.push(`${p.id} in ${name(p.set)} -> ${others.map(name).join(" | ")} [${e.title.slice(0, 40)}]`)
  }
  console.log(`   own set ${own}, another set ${other}, both ${both}, none ${none}`)
  console.log("   pointed at another set (a stray page in its set, or a wrong suggestion):")
  for (const line of strays.slice(0, 60)) console.log(`     ${line}`)
}

const [verb, a, b] = process.argv.slice(2)
if (verb === "sql") {
  console.log(`-- pages (every done page with its stored OCR):\n${PAGES_SQL}\n\n-- batches (which uploaded file each page came from):\n${BATCHES_SQL}\n\n-- holders (staging sets that are no note sets, for suggestions):\n${HOLDERS_SQL}`)
} else if (verb === "pages" && a) {
  await censusPages(a)
} else if (verb === "batches" && a && b) {
  censusBatches(a, b)
} else if (verb === "marks" && a) {
  censusMarks(a)
} else if (verb === "suggestions" && a && b) {
  censusSuggestions(a, b)
} else {
  console.error("usage: ocr-census.mts sql | pages <pages.csv> | batches <pages.csv> <batch-pages.csv> | marks <pages.csv> | suggestions <pages.csv> <holders.csv>   (see the header)")
  process.exit(2)
}
