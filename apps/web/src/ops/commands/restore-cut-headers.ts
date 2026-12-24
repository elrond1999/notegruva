/**
 * Put the part name back on stored pages that lost it to the crop (before
 * 2026-12-23; docs/spec/processing-pipeline.md, *Bleed detection*).
 *
 *   pnpm ops restore-cut-headers                        # dry run: which pages, in every set
 *   pnpm ops restore-cut-headers --set <id>             # dry run, one note set
 *   pnpm ops restore-cut-headers --set <id> --execute   # stores the whole pages
 *   pnpm ops restore-cut-headers --page <id>            # dry run, one page known to be cut
 *
 * Reads each page in use from its source PDF, 1 to 2 s a page, so name the sets
 * when you know them: every set takes over an hour. Starts no analysis. A set
 * with restored pages says "sider er endret" and waits for "Analyser på nytt",
 * like after "Rediger bilde", and can not be uploaded until then. An unsorted
 * page is queued to be read at once. Approvals, voices and everything else a
 * person set stay. Safe to stop and run again: a restored page is whole and is
 * not listed again. No page is opened for anyone to look at.
 *
 * A page that was read again after the cut has a new crop, measured in the cut
 * image, so the check can not see it. `.claude/skills/diagnose/source-tops.mts`
 * finds those. Name one with `--page` when that script says "turn 0": the page
 * is then made again from its scan with no check of the old crop.
 */
import { findCutHeaders, pagesInUse, restoreCutHeaders, type PageInUse } from "@/lib/cut-headers"
import { defineOpsCommand } from "@/ops/define"

const collect = (value: string, previous: string[] = []) => [...previous, value]

/** "Title (set id): 3 pages" per set, most pages first. */
function bySet(pages: readonly PageInUse[]): string[] {
  const sets = new Map<string, { title: string; pages: number }>()
  for (const { noteSetId, title } of pages) {
    const set = sets.get(noteSetId) ?? { title: title ?? "no title", pages: 0 }
    set.pages++
    sets.set(noteSetId, set)
  }
  return [...sets]
    .sort(([, a], [, b]) => b.pages - a.pages)
    .map(([id, set]) => `  ${String(set.pages).padStart(3)}  ${set.title} (${id})`)
}

export const restoreCutHeadersCommand = defineOpsCommand({
  name: "restore-cut-headers",
  description: "put the part name back on pages that lost it to the crop",
  mutates: true,
  options: (cmd) =>
    cmd
      .option("--set <id>", "only the pages of this note set (repeat for more)", collect)
      .option("--page <id>", "only this page, known to be cut: no check of its old crop (repeat for more)", collect),
  async run({ options, apply, log }) {
    const progress = (word: string) => (done: number, of: number) => {
      if (done % 50 === 0 || done === of) log(`${word} ${done} of ${of} pages`)
    }
    if (options.page && options.set) throw new Error("use --set or --page, not both")
    const pages = await pagesInUse(options.page ? { ids: options.page } : { noteSetIds: options.set })
    if (options.page && pages.length < options.page.length) throw new Error("a named page is not in use, or has no source scan or crop")
    const found = options.page
      ? { checked: 0, cut: pages, changed: [], failed: [] }
      : await findCutHeaders(pages, progress("checked"))
    log(`pages checked           ${found.checked}`)
    log(`header cut off          ${found.cut.length}`)
    for (const line of bySet(found.cut)) log(line)
    if (found.changed.length > 0) {
      log(`cut, but changed since  ${found.changed.length} (left as they are)`)
      for (const line of bySet(found.changed)) log(line)
    }
    for (const { id, reason } of found.failed) log(`could not read page ${id}: ${reason}`)
    if (found.cut.length === 0) return

    const result = await apply(`store ${found.cut.length} whole pages over the cut ones`, () =>
      restoreCutHeaders(found.cut, progress("stored")),
    )
    if (!result) return
    log(`restored                ${result.restored.length}`)
    log(`waiting for a new read  ${result.queued} unsorted pages (within half an hour)`)
    for (const { id, reason } of result.left) log(`left page ${id}: ${reason}`)
    for (const { id, reason } of result.failed) log(`failed page ${id}, run again: ${reason}`)
  },
})
