/**
 * Read the text up the side of every page that was processed before it was
 * stored (docs/spec, *Processing pipeline* → *Margin text*), so a store's order
 * number works on those pages too.
 *
 *   pnpm ops read-margins                        # dry run: how many pages
 *   pnpm ops read-margins --limit 20 --execute   # the 20 newest
 *   pnpm ops read-margins --execute              # all
 *
 * Moves no page and starts no analysis. Safe to stop and run again: a page that
 * was read is not read twice. The text can name a buyer, so none is printed.
 */
import { InvalidArgumentError } from "@commander-js/extra-typings"
import { pagesWithoutMargins, readAndStoreMargins } from "@/lib/margin-read"
import { defineOpsCommand } from "@/ops/define"

function count(value: string): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new InvalidArgumentError("a whole number above 0")
  return n
}

export const readMargins = defineOpsCommand({
  name: "read-margins",
  description: "read the text in the side margins of pages processed before it was stored",
  mutates: true,
  options: (cmd) => cmd.option("--limit <pages>", "read only this many, newest first", count),
  async run({ options, apply, log }) {
    const all = await pagesWithoutMargins()
    const pages = all.slice(0, options.limit)
    log(`pages without margin text  ${all.length}`)
    if (pages.length === 0) return
    const result = await apply(`read the margins of ${pages.length} pages`, () =>
      readAndStoreMargins(pages, (done) => {
        if (done % 50 === 0 || done === pages.length) log(`${done} of ${pages.length}`)
      }),
    )
    if (!result) return
    log(`read                       ${result.read}`)
    log(`with text in a margin      ${result.withText}`)
    log(`could not be read          ${result.failed}`)
  },
})
