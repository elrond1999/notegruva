/**
 * Judge every stored **Avskåret?** mark again and remove the ones the scan check
 * no longer makes (docs/spec, *Scan check*).
 *
 *   pnpm ops recheck-scan-cut             # dry run
 *   pnpm ops recheck-scan-cut --execute   # removes the false marks
 *
 * Reads the pages from their source PDFs, so it takes a while. Sends no email
 * and starts no analysis: which copy of a page is shown changes the next time
 * its set is analyzed. Safe to run again: a removed mark is not read twice. No
 * page is opened for anyone to look at.
 */
import { clearScanCuts, recheckScanCuts } from "@/lib/scan-cut-recheck"
import { defineOpsCommand } from "@/ops/define"

export const recheckScanCut = defineOpsCommand({
  name: "recheck-scan-cut",
  description: "read the pages marked Avskåret? again, and remove the marks the scan check no longer makes",
  mutates: true,
  options: (cmd) => cmd,
  async run({ apply, log }) {
    const { checked, falseIds, failed } = await recheckScanCuts((done, of) => {
      if (done % 10 === 0 || done === of) log(`read ${done} of ${of} files`)
    })
    log(`marked pages read again  ${checked}`)
    log(`still cut                ${checked - falseIds.length}`)
    log(`not cut                  ${falseIds.length}`)
    for (const { id, reason } of failed) log(`could not read page ${id}, mark kept: ${reason}`)
    if (falseIds.length === 0) return
    const cleared = await apply(`remove the mark from ${falseIds.length} pages`, () => clearScanCuts(falseIds))
    if (cleared !== undefined) log(`removed ${cleared} marks, the voices cut from those pages included`)
  },
})
