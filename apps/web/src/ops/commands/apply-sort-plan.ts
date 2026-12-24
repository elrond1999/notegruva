/**
 * Move pages between note sets and merge sets, from a plan file made by
 * checking a whole library (`.claude/skills/diagnose/music-check.mts`).
 *
 *   pnpm ops apply-sort-plan --org <orgId> --plan <file.json>            # dry run
 *   pnpm ops apply-sort-plan --org <orgId> --plan <file.json> --execute
 *
 * The file: { "place": [{ "from"?: [set ids], "to": set id or "new", "pages" }], "merge": [{ "from", "into" }],
 *             "titles"?: [{ "page", "title", "arranger"?: [names] }], "ignore"?: [pages of "place" to set aside once moved],
 *             "voices"?: [{ "page", "like": a page with that voice, "voice"?: another number }] }
 * (lib/sort-plan.ts). Run it again after a stop: what is done is skipped.
 *
 * Titles and voices are set by a second run, after the analysis, which writes its own.
 *
 * Nothing is analyzed here. The changed sets are left "file_processing" and the
 * recovery sweep (lib/ingest-recovery.ts) starts them on a worker. It leaves
 * out a set that is the staging set of its own batch (a one-song batch): that
 * one needs "Kjør på nytt → Analyse" on its page, and is listed at the end.
 */
import { readFileSync } from "node:fs"
import { and, eq, inArray } from "drizzle-orm"
import { db } from "@/db/index"
import { ingestBatches, noteSets } from "@/db/schema"
import { parseOrg } from "@/ops/commands/music-read-all"
import { defineOpsCommand } from "@/ops/define"

/** A closed port. With no workers' address a kick would run the whole analysis here, against production. */
const NO_WORKERS = "http://127.0.0.1:9"

export const applySortPlanCommand = defineOpsCommand({
  name: "apply-sort-plan",
  description: "move pages between note sets and merge sets, from a checked plan file",
  mutates: true,
  options: (cmd) => cmd.requiredOption("--org <orgId>", "the org", parseOrg).requiredOption("--plan <file>", "the plan, JSON"),
  async run({ options, apply, log }) {
    process.env.CLAIM_FANOUT_URL = NO_WORKERS
    // Loaded here: it pulls in the login library, which the command list must not.
    const { applySortPlan, parseSortPlan, sortPlanState } = await import("@/lib/sort-plan")
    const plan = parseSortPlan(JSON.parse(readFileSync(options.plan, "utf8")))
    const state = await sortPlanState(options.org, plan)
    const name = (id: string) => (id === "new" ? "a new set" : (state.titles.get(id) ?? id))
    for (const s of state.takeOut) log(`take ${s.pages.length} pages out of ${name(s.from)}`)
    for (const s of state.putIn) log(`put ${s.pages.length} pages in ${name(s.to)}`)
    for (const s of state.merge) log(`merge ${name(s.from)} into ${name(s.into)}`)
    if (state.ignore.length > 0) log(`set ${state.ignore.length} of the pages aside (ignored) in their set`)
    for (const t of state.retitle) log(`title ${t.was ?? "(none)"} → ${t.title}${t.arranger ? `, arranger: ${t.arranger.join(", ") || "none"}` : ""}`)
    if (state.titlesWaiting > 0) log(`${state.titlesWaiting} titles wait for the moves and the analysis: run again after`)
    for (const v of state.revoice) log(`page ${v.page} → ${v.instrument.name} ${v.instrument.voice}${v.hidden ? " (hidden as a copy now)" : ""}`)
    if (state.voicesWaiting > 0) log(`${state.voicesWaiting} voices wait for the moves and the analysis: run again after`)
    log(`already done: ${state.pagesDone} pages, ${state.mergesDone} merges`)
    if (state.refused.length > 0) throw new Error(`Refused:\n  ${state.refused.join("\n  ")}`)
    const changes = state.putIn.length + state.merge.length + state.retitle.length + state.ignore.length + state.revoice.length
    if (changes === 0) return

    const touched = [...state.takeOut.map((s) => s.from), ...state.putIn.map((s) => s.to), ...state.merge.map((s) => s.into)]
    const own = await db
      .select({ title: noteSets.title })
      .from(noteSets)
      .innerJoin(ingestBatches, eq(ingestBatches.stagingNoteSetId, noteSets.id))
      .where(and(eq(noteSets.orgId, options.org), inArray(noteSets.id, touched.filter((id) => id !== "new"))))
    await apply(`move ${state.putIn.reduce((n, s) => n + s.pages.length, 0)} pages, merge ${state.merge.length} sets, set ${state.retitle.length} titles and ${state.revoice.length} voices`, () =>
      applySortPlan(options.org, state, log),
    )
    if (own.length > 0) log(`press "Kjør på nytt → Analyse" on: ${own.map((s) => s.title).join(", ")}`)
  },
})
