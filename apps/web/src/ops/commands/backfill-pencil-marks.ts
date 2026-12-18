/**
 * Measure the pencil marks on every page stored before the worker measured
 * them (docs/spec.md, *Dedupe*: **Copies with pencil marks lose canonical**).
 *
 *   pnpm ops backfill-pencil-marks                       # dry run: how many pages
 *   pnpm ops backfill-pencil-marks --set <id> --execute  # one note set
 *   pnpm ops backfill-pencil-marks --execute             # every page
 *
 * Runs on the laptop (no Fly cost): reads each raw page from the bucket and
 * measures it, about 0.15 s of CPU a page. Starts no analysis: which copy of a
 * page a set shows changes the next time the set is analyzed. Safe to stop and
 * run again: a measured page is not listed again. No page is opened for anyone
 * to look at.
 */
import { InvalidArgumentError } from "@commander-js/extra-typings"
import { backfillPencils, pagesWithoutPencil } from "@/lib/pencil-backfill"
import { defineOpsCommand } from "@/ops/define"

function positiveInt(value: string): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new InvalidArgumentError("a whole number of 1 or more")
  return n
}

const collect = (value: string, previous: string[] = []) => [...previous, value]

export const backfillPencilMarks = defineOpsCommand({
  name: "backfill-pencil-marks",
  description: "measure the pencil marks on every page that has no measure yet",
  mutates: true,
  options: (cmd) =>
    cmd
      .option("--set <id>", "only the pages of this note set (repeat for more)", collect)
      .option("--limit <n>", "only this many pages (a trial run)", positiveInt)
      .option("--concurrency <n>", "pages at a time", positiveInt, 6),
  async run({ options, apply, log }) {
    const pages = await pagesWithoutPencil({ limit: options.limit, noteSetIds: options.set })
    log(`pages without a pencil measure  ${pages.length}${options.limit ? ` (limit ${options.limit})` : ""}`)
    if (pages.length === 0) return
    const started = Date.now()
    const result = await apply(`measure and store the pencil on ${pages.length} pages`, () =>
      backfillPencils(pages, {
        concurrency: options.concurrency,
        onProgress: (done, of) => {
          if (done % 100 === 0 || done === of) {
            const perPage = (Date.now() - started) / done
            log(`measured ${done} of ${of}, about ${Math.round(((of - done) * perPage) / 60000)} min left`)
          }
        },
      }),
    )
    if (!result) return
    log(`measured     ${result.measured}`)
    log(`with pencil  ${result.withPencil}`)
    log(`failed       ${result.failed.length}${result.failed.length ? " (run again to retry them)" : ""}`)
    for (const { id, reason } of result.failed.slice(0, 20)) log(`  ${id}: ${reason}`)
  },
})
