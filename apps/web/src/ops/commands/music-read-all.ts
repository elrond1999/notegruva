/**
 * Read the music of every page of an org that has not been read (docs/spec,
 * *Matching by music* → the reading step only).
 *
 *   pnpm ops music-read-all --org <orgId>                       # dry run: what is left
 *   pnpm ops music-read-all --org <orgId> --waiting 100 --execute
 *
 * Fills the reading queue up to `--waiting` pages and stops, so it is run again
 * until nothing is left. Judges and places nothing (lib/music-read-all.ts).
 * Safe to run again: a page that has been queued is not queued twice, also when
 * reading it failed.
 */
import { InvalidArgumentError } from "@commander-js/extra-typings"
import { startOmrMachine } from "@/lib/omr-machine"
import { orgHasFeature } from "@/lib/org-features"
import { READ_ALL_MAX_WAITING, queueForReading, unreadPages } from "@/lib/music-read-all"
import { waitingInQueue } from "@/lib/omr-jobs"
import { defineOpsCommand } from "@/ops/define"

export function parseOrg(value: string): string {
  if (!/^org_[A-Za-z0-9]{10,40}$/.test(value)) throw new InvalidArgumentError("expected an org id (org_...)")
  return value
}

export function parseWaiting(value: string): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > READ_ALL_MAX_WAITING) {
    throw new InvalidArgumentError(`expected a whole number from 1 to ${READ_ALL_MAX_WAITING}: a page that waits two hours is given up`)
  }
  return n
}

export const musicReadAll = defineOpsCommand({
  name: "music-read-all",
  description: "read the music of an org's unread pages, a queue-full at a time; places and suggests nothing",
  mutates: true,
  options: (cmd) =>
    cmd
      .requiredOption("--org <orgId>", "the org", parseOrg)
      .option("--waiting <n>", "fill the queue up to this many waiting pages", parseWaiting, 100),
  async run({ options, apply, log }) {
    // The flag decides, here as in the app: this command is no way around it.
    if (!(await orgHasFeature(options.org, "music"))) {
      throw new Error("The org does not have the music flag (WorkOS dashboard, Feature Flags).")
    }
    const [unread, waiting] = [await unreadPages(options.org), await waitingInQueue()]
    log(`pages not read      ${unread.ids.length} (${unread.shown} shown, ${unread.copies} hidden as copies, ${unread.ignored} ignored)`)
    log(`waiting in the queue  ${waiting}`)
    const next = unread.ids.slice(0, Math.max(0, options.waiting - waiting))
    if (next.length === 0) return
    await apply(`queue ${next.length} pages and start the OMR machine`, async () => {
      log(`queued: ${await queueForReading(next)} pages, machine: ${await startOmrMachine()}`)
    })
  },
})
