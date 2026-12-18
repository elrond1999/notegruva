/**
 * Make the lightbox's display image (1600 px WebP) for every page that has none
 * yet (docs/spec/storage-and-database.md, *Blob categories*).
 *
 *   pnpm ops backfill-display-images                  # dry run: how many pages
 *   pnpm ops backfill-display-images --limit 20 --execute
 *   pnpm ops backfill-display-images --execute
 *
 * Runs on the laptop (no Fly cost): reads each cleaned image from the bucket,
 * resizes it with sharp and uploads the copy. About 0.3 s of CPU a page, so
 * 7,000 pages take half an hour or so at the default concurrency. Safe to stop
 * and run again: a page with a display image is not listed again. No page is
 * opened for anyone to look at.
 */
import { InvalidArgumentError } from "@commander-js/extra-typings"
import { backfillDisplays, pagesWithoutDisplay } from "@/lib/display-backfill"
import { defineOpsCommand } from "@/ops/define"

function positiveInt(value: string): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) throw new InvalidArgumentError("a whole number of 1 or more")
  return n
}

export const backfillDisplayImages = defineOpsCommand({
  name: "backfill-display-images",
  description: "make the lightbox's 1600 px display image for every page that has none",
  mutates: true,
  options: (cmd) =>
    cmd
      .option("--limit <n>", "only this many pages (a trial run)", positiveInt)
      .option("--concurrency <n>", "pages at a time", positiveInt, 6),
  async run({ options, apply, log }) {
    const pages = await pagesWithoutDisplay(options.limit)
    log(`pages without a display image  ${pages.length}${options.limit ? ` (limit ${options.limit})` : ""}`)
    if (pages.length === 0) return
    log(`expected size                  about ${Math.round((pages.length * 0.2) / 100) / 10} GB (200 KB a page)`)
    const started = Date.now()
    const result = await apply(`make and store ${pages.length} display images`, () =>
      backfillDisplays(pages, {
        concurrency: options.concurrency,
        onProgress: (done, of) => {
          if (done % 50 === 0 || done === of) {
            const perPage = (Date.now() - started) / done
            log(`made ${done} of ${of}, about ${Math.round(((of - done) * perPage) / 60000)} min left`)
          }
        },
      }),
    )
    if (!result) return
    log(`stored  ${result.stored} display images, ${Math.round(result.bytes / 1e6)} MB`)
    log(`failed  ${result.failed.length}${result.failed.length ? " (run again to retry them)" : ""}`)
    for (const { id, reason } of result.failed.slice(0, 20)) log(`  ${id}: ${reason}`)
  },
})
