/**
 * Print the order the app shows each voice's pages in, next to scan order.
 *
 *   npx tsx .claude/skills/diagnose/page-order.mts <noteSetId> [--reread]
 *
 * Runs the app's own `sortPagesInPart` (apps/web/src/lib/page-order.ts) on
 * the stored pages of a set (instrument pages, not ignored, not a duplicate),
 * so the output is the order a member sees, without a browser. Per voice it
 * prints two lines, scan order and shown order, one cell per page:
 *
 *   <sort_order>[hints]{song numbers}
 *
 * hints: `p3` printed page number, `s5` lowest song number, `F` first-page
 * sign, `b92` bar-number hint, `M` dragged by a person. The song numbers are
 * the "5. Stille Nacht" headings this checkout's parser reads in the stored
 * OCR lines, joined with `+`. A voice whose shown order differs from scan
 * order is marked `<< differs`. That is not proof of a bug (a stack fed back
 * sides first is rightly re-ordered): read the cells.
 *
 * `--reread` shows the order after "Kjør på nytt → Analyse" instead: the
 * song numbers and the bar number read again from the stored lines by this
 * checkout (`rereadHints` in `library-pages.mts`), no new OCR.
 *
 * A set id that starts with a dash goes straight after the script name; a
 * `--` before it breaks it. Reads through `prod-sql.sh` (read-only
 * transaction), so it is allowed in auto mode. Nothing needs building.
 */
import { sortPagesInPart, type PageOrderHints } from "../../../apps/web/src/lib/page-order.ts"
import { asEntry, byVoice, loadSetPages, rereadHints, voiceName, type LibraryPage } from "./library-pages.mts"

const noteSetId = process.argv[2]
const reread = process.argv.includes("--reread")
if (!noteSetId || !/^[\w-]+$/.test(noteSetId)) {
  console.error("usage: page-order.mts <noteSetId> [--reread]")
  process.exit(2)
}
const pages = loadSetPages(noteSetId)
if (pages.length === 0) {
  console.error(`no instrument pages in note set ${noteSetId}`)
  process.exit(1)
}

const hintsOf = (p: LibraryPage): PageOrderHints => (reread ? rereadHints(p) : (p.po ?? {}))
function cell(p: LibraryPage): string {
  const h = hintsOf(p)
  const page = p.inst?.pageIndex ?? h.page
  const hints = [
    page !== undefined ? `p${page}` : "",
    h.songs?.length ? `s${Math.min(...h.songs)}` : "",
    h.first ? "F" : "",
    h.bar !== undefined ? `b${h.bar}` : "",
    h.manual ? "M" : "",
  ].join("")
  const songs = rereadHints(p).songs ?? []
  return `${p.so}[${hints}]${songs.length > 0 ? `{${songs.join("+")}}` : ""}`
}

let differs = 0
const voices = byVoice(pages)
for (const list of voices.values()) {
  // The app's own types want a full PageEntry; the sort reads only these fields.
  const shown = sortPagesInPart(list.map((p) => asEntry(p, hintsOf(p))) as never[]) as { id: string }[]
  const scanLine = list.map(cell).join(" | ")
  const shownLine = shown.map((e) => cell(list.find((p) => p.id === e.id)!)).join(" | ")
  const same = scanLine === shownLine
  if (!same) differs++
  console.log(`${voiceName(list[0])} (${list.length} pages)${same ? "" : "   << differs"}`)
  console.log(`  scan:  ${scanLine}`)
  if (!same) console.log(`  shown: ${shownLine}`)
}
console.log(`\n${differs} of ${voices.size} voices shown in another order than scanned${reread ? " (after an Analyse)" : ""}`)
