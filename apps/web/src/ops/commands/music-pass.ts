/**
 * Run the music pass on a batch that is already grouped (docs/spec,
 * *Matching by music* → *Trying it and judging it*): for a batch from before
 * the `music` flag was set, or to try the pass by hand.
 *
 *   pnpm ops music-pass --batch <batchId>             # dry run
 *   pnpm ops music-pass --batch <batchId> --execute   # queues the reading
 *
 * The dry run measures the staff width of pages that have none stored (in
 * memory), and says how many pages have candidate sets (unsorted, and in a
 * set by scan order) and how many pages would be read. `--execute` stores the widths, queues the pages and starts
 * the OMR machine. The verdicts are made by the web app when the last page
 * is read, so there is nothing to wait for here: look at the batch's pages
 * in the app a few minutes later, or run `music-report`.
 *
 * Safe to run again: a page that is queued or read keeps its row, and a
 * page's match is written once.
 *
 * Staff widths are measured from the cleaned page with pixel sums only; no
 * page is opened for anyone to look at, and nothing read is printed.
 */
import { InvalidArgumentError } from "@commander-js/extra-typings"
import { loadMusicPass, measureMissingStaffWidths, musicPassReads, queueMusicPass, storeStaffWidths } from "@/lib/music-pass"
import { omrConfigured } from "@/lib/omr-auth"
import { readPages } from "@/lib/omr-jobs"
import { orgHasFeature } from "@/lib/org-features"
import { defineOpsCommand } from "@/ops/define"

/** An id as `createId` makes them: letters, digits, `_` and `-`. */
export function parseBatchId(value: string): string {
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(value)) throw new InvalidArgumentError("expected a batch id")
  return value
}

export const musicPass = defineOpsCommand({
  name: "music-pass",
  description: "run the music pass on a grouped batch: measure missing staff widths, queue the pages to read",
  mutates: true,
  options: (cmd) => cmd.requiredOption("--batch <batchId>", "the ingest batch", parseBatchId),
  async run({ options, apply, log }) {
    const batchId = options.batch
    const widths = await measureMissingStaffWidths(batchId)
    const pass = await loadMusicPass(batchId, widths)
    if ("skip" in pass) {
      log(`Nothing to do: ${pass.skip}.`)
      return
    }
    // The flag decides, here as in the app: this command is no way around it.
    if (!(await orgHasFeature(pass.orgId, "music"))) {
      throw new Error("The batch's org does not have the music flag (WorkOS dashboard, Feature Flags).")
    }
    const toRead = await musicPassReads(pass)
    const read = await readPages(toRead)
    const measured = [...widths.values()].filter((w) => w !== null).length
    log(`unsorted pages                   ${pass.unsorted}`)
    log(`pages in a set by scan order     ${pass.inSets}`)
    log(`note sets the batch's pages went to  ${pass.sets}`)
    log(`other note sets with named pages     ${pass.otherSets}`)
    log(`staff widths measured now        ${widths.size} (${measured} with staves)`)
    log(`pages with candidate sets        ${pass.plan.length}`)
    log(`pages to read                    ${toRead.length - read.size} (${read.size} read already)`)
    if (pass.plan.length === 0) {
      log("No page has a candidate set: nothing to read.")
      return
    }
    if (!omrConfigured()) {
      log("OMR_SECRET is not set here: --execute would queue nothing.")
    }
    if (widths.size > 0) {
      await apply(`store ${widths.size} staff widths`, () => storeStaffWidths(widths))
    }
    const queued = await apply(`queue ${toRead.length - read.size} pages and start the OMR machine`, () =>
      queueMusicPass(batchId, pass.orgId),
    )
    if (queued === undefined) return
    if (queued.status === "queued") log(`queued: ${queued.toRead} pages wait, machine: ${queued.machine}`)
    else if (queued.status === "scored") {
      log(
        `every page was read already: ${queued.result.placed} placed (${queued.result.movedOut} moved out of a set), ${queued.result.suggested} suggested, ${queued.result.waiting} wait for a set's analysis`,
      )
    } else log(`not queued: ${queued.status === "skipped" ? queued.reason : "the pass is off here (no OMR_SECRET, or no flag)"}`)
  },
})
