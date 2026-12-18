/**
 * Every voice whose shown page order a change to `apps/web/src/lib/page-order.ts`
 * (or to the hint readers in the parser) would change, across all done sets.
 * Read-only. Compares HEAD's `sortPagesInPart` (through `head-copy.mts`) with
 * the working tree's, so run it before committing the change.
 *
 *   npx tsx .claude/skills/diagnose/compare-page-order.mts
 *
 * Per changed voice it prints the order today (HEAD, stored hints), at deploy
 * (working tree, stored hints) and after "Kjør på nytt → Analyse" (working
 * tree, hints re-read by this checkout, `rereadHints` in `library-pages.mts`),
 * one cell per page: `<sort_order>[<page><F><b bar><s song>]`. The owner
 * wants this list before a page-order change is merged. 2026-12-15, the song
 * book change: 11 voices in 6 sets outside the two song books, 4 at deploy.
 */
import type { PageOrderHints } from "../../../apps/web/src/lib/page-order.ts"
import { importHeadAndNow } from "./head-copy.mts"
import { asEntry, byVoice, loadLibraryPages, rereadHints, voiceName, type LibraryPage } from "./library-pages.mts"

type PageOrder = typeof import("../../../apps/web/src/lib/page-order.ts")
const { head, now, cleanup } = await importHeadAndNow<PageOrder>("apps/web/src/lib/page-order.ts")
cleanup()

const order = (sort: PageOrder["sortPagesInPart"], list: LibraryPage[], reread: boolean) =>
  (sort(list.map((r) => asEntry(r, reread ? rereadHints(r) : r.po)) as never[]) as { id: string }[]).map((e) => e.id)
const cell = (r: LibraryPage, h: PageOrderHints) =>
  `${r.so}[${r.inst?.pageIndex ?? h.page ?? ""}${h.first ? "F" : ""}${h.bar !== undefined ? `b${h.bar}` : ""}${h.songs ? `s${h.songs[0]}` : ""}]`
const cells = (list: LibraryPage[], ids: string[], reread: boolean) =>
  ids
    .map((id) => {
      const r = list.find((x) => x.id === id)!
      return cell(r, reread ? rereadHints(r) : (r.po ?? {}))
    })
    .join(" ")

let atDeploy = 0
let afterAnalyse = 0
const bySet = new Map<string, number>()
for (const list of byVoice(loadLibraryPages()).values()) {
  if (list.length < 2) continue
  const today = order(head.sortPagesInPart, list, false)
  const deploy = order(now.sortPagesInPart, list, false)
  const after = order(now.sortPagesInPart, list, true)
  if (today.join() === deploy.join() && today.join() === after.join()) continue
  if (today.join() !== deploy.join()) atDeploy++
  if (today.join() !== after.join()) afterAnalyse++
  bySet.set(list[0].title, (bySet.get(list[0].title) ?? 0) + 1)
  const scan = after.join() === list.map((r) => r.id).join() ? "   (= scan order)" : ""
  console.log(`${list[0].title} / ${voiceName(list[0])}`)
  console.log(`   today:         ${cells(list, today, false)}`)
  if (deploy.join() !== today.join()) console.log(`   at deploy:     ${cells(list, deploy, false)}`)
  console.log(`   after Analyse: ${cells(list, after, true)}${scan}`)
}
const total = [...bySet.values()].reduce((a, b) => a + b, 0)
console.log(`\n${total} voices in ${bySet.size} sets change; at deploy ${atDeploy}, after an Analyse ${afterAnalyse}`)
