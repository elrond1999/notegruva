/**
 * Give the note sets an org already has a music reference (docs/spec,
 * *Matching by music*): sets analyzed before references existed. A set
 * analyzed later gets one by itself.
 *
 *   pnpm ops music-reference --org <orgId>             # dry run: how many sets and pages
 *   pnpm ops music-reference --org <orgId> --execute   # asks for them
 *
 * `--execute` only marks the sets: the app's minute sweep has the pages read,
 * picks, and then compares the waiting pages. It starts within a minute, or
 * within 30 when nothing has been uploaded lately. Run it again without `--execute`
 * to see how far it is. Safe to run again: only sets with no reference picked
 * and none asked for are marked.
 *
 * Prints counts only, never what was read.
 */
import { loadReferenceVoices, referenceOverview, requestMusicReferences } from "@/lib/music-reference"
import { jobStatuses } from "@/lib/omr-jobs"
import { orgHasFeature } from "@/lib/org-features"
import { parseOrg } from "@/ops/commands/music-read-all"
import { defineOpsCommand } from "@/ops/define"

export const musicReference = defineOpsCommand({
  name: "music-reference",
  description: "pick two matching voices of each analyzed set of an org, for stray pages to be compared with",
  mutates: true,
  options: (cmd) => cmd.requiredOption("--org <orgId>", "the org", parseOrg),
  async run({ options, apply, log }) {
    // The flag decides, here as in the app: this command is no way around it.
    if (!(await orgHasFeature(options.org, "music"))) {
      throw new Error("The org does not have the music flag (WorkOS dashboard, Feature Flags).")
    }
    const sets = await referenceOverview(options.org)
    log(`sets with a reference            ${sets.sure}`)
    log(`sets where no two voices matched ${sets.unsure}`)
    log(`sets being worked on             ${sets.working}`)
    log(`sets not looked at               ${sets.missing.length}`)
    if (sets.missing.length === 0) return
    let twoVoices = 0
    const wanted: string[] = []
    for (const id of sets.missing) {
      const voices = await loadReferenceVoices(id)
      if (voices.length < 2) continue
      twoVoices++
      wanted.push(...voices.slice(0, 2).flat())
    }
    const read = await jobStatuses(wanted)
    log(`  with two voices to try         ${twoVoices}`)
    log(`  pages to read for them         ${wanted.filter((id) => !read.has(id)).length} (${read.size} queued or read already; a third voice adds more)`)
    await apply(`ask for a reference for ${sets.missing.length} sets`, () => requestMusicReferences(sets.missing))
  },
})
