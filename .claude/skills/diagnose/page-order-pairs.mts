/**
 * Score the page-order rules on every pair of pages whose true order is
 * known: two pages of one voice with different printed page numbers. The
 * page number is taken away, the app's own `sortPagesInPart` orders the
 * voice by its other rules, and each pair counts as right or wrong.
 * Read-only, whole library (done sets, part pages in use).
 *
 *   npx tsx .claude/skills/diagnose/page-order-pairs.mts
 *
 * Run it before and after a change to `apps/web/src/lib/page-order.ts` or to
 * `barNumberHint` in `packages/parser/src/footer.ts`: both are imported from
 * this checkout. Three lines are printed:
 *
 * - scan order alone (the floor);
 * - the stored hints (`clean_analysis.pageOrder`, as written at each set's
 *   last analysis);
 * - the stored hints with `bar` and `songs` read again from the stored
 *   `rawLines` by this checkout's parser (`library-pages.mts`), so a parser
 *   change shows without re-analysing a set.
 *
 * It also counts the voices whose order depends on the order the pages are
 * handed in (sorted from scan order and from the reverse, with the re-read
 * hints and the real page numbers): above zero means the sort is not one
 * consistent order.
 *
 * 2026-12-15, before the song book change: 831 pairs; scan order 615 right,
 * stored hints 764 right and 67 wrong, bar re-read 791 and 40, and 7 of 197
 * voices unstable. The gap between the stored and the re-read line is stale
 * stored hints (101 pages in 9 sets), not a rule: to judge a rule change,
 * compare the "re-read" line before and after.
 */
import { sortPagesInPart } from "../../../apps/web/src/lib/page-order.ts"
import { asEntry, byVoice, loadLibraryPages, rereadHints, type LibraryPage } from "./library-pages.mts"

type Row = LibraryPage
const rows = loadLibraryPages()
const voices = byVoice(rows)

const pageNo = (r: Row): number => r.inst?.pageIndex ?? r.po?.page ?? 1

/** The page as the app's sort wants it, with its page number taken away. */
function entry(r: Row, hints: "stored" | "reread") {
  const { page: _page, ...rest } = (hints === "stored" ? r.po : rereadHints(r)) ?? {}
  const { pageIndex: _pageIndex, ...inst } = r.inst ?? {}
  return { ...asEntry(r, rest), assignedInstrument: inst }
}
type Order = (list: Row[]) => string[]
const bySort =
  (hints: "stored" | "reread"): Order =>
  (list) =>
    (sortPagesInPart(list.map((r) => entry(r, hints)) as never[]) as { id: string }[]).map((e) => e.id)

function score(label: string, order: Order): void {
  let right = 0
  let wrong = 0
  for (const list of voices.values()) {
    const known = list.filter((r) => !r.po?.manual)
    if (new Set(known.map(pageNo)).size < 2) continue
    const rank = new Map(order(known).map((id, i) => [id, i]))
    for (let i = 0; i < known.length; i++)
      for (let j = i + 1; j < known.length; j++) {
        const a = known[i]
        const b = known[j]
        if (pageNo(a) === pageNo(b)) continue
        if (rank.get(a.id)! < rank.get(b.id)! === pageNo(a) < pageNo(b)) right++
        else wrong++
      }
  }
  console.log(`${label.padEnd(34)} ${right} right, ${wrong} wrong of ${right + wrong} pairs`)
}

console.log(`${rows.length} part pages, ${voices.size} voices`)
score("scan order alone", (list) => list.map((r) => r.id))
score("stored hints", bySort("stored"))
score("hints re-read by this checkout", bySort("reread"))

// With the real page numbers: does the order depend on the input order?
let unstable = 0
let multi = 0
const names: string[] = []
for (const list of voices.values()) {
  if (list.length < 3 || list.some((r) => r.po?.manual)) continue
  multi++
  const asApp = (r: Row) => asEntry(r, rereadHints(r))
  const forward = (sortPagesInPart(list.map(asApp) as never[]) as { id: string }[]).map((e) => e.id).join()
  const backward = (sortPagesInPart([...list].reverse().map(asApp) as never[]) as { id: string }[]).map((e) => e.id).join()
  if (forward !== backward) {
    unstable++
    names.push(`${list[0].title} / ${list[0].inst?.name} ${list[0].inst?.voice ?? ""}`)
  }
}
console.log(`\n${unstable} of ${multi} voices with 3+ pages sort differently when the pages come in reverse`)
for (const n of names.slice(0, 12)) console.log(`   ${n}`)
