/**
 * Which OCR lines in prod change between a title and no title when you change
 * `usableTitle` (NOTATION_WORDS, noise lines) in core's group-pages.ts.
 * Compares HEAD's rule with the working tree's on every distinct line OCR read
 * in prod (about 20,000 on 2026-11-17), and prints each line that changes.
 *
 *   npx tsx .claude/skills/diagnose/compare-titles.mts
 *
 * Reads prod through prod-sql.sh (read-only). Run from anywhere in the repo.
 * Every changed line should be junk; a real title in the list is a false hit.
 */
import { importHeadAndNow, prodJson } from "./head-copy.mjs"

type GroupPages = typeof import("../../../packages/core/src/pipeline/group-pages.js")

const lines = prodJson<string[]>(
  "select json_agg(t) from (select distinct l->>'text' t from stage_runs sr, jsonb_array_elements(sr.result->'rawLines') l where sr.stage = 'extract' and length(l->>'text') between 3 and 80) x",
)
const { head, now, cleanup } = await importHeadAndNow<GroupPages>("packages/core/src/pipeline/group-pages.ts")
try {
  const changed = lines.filter((l) => head.usableTitle(l) !== now.usableTitle(l))
  console.log(`${lines.length} distinct lines, ${changed.length} change`)
  for (const l of changed) console.log(`${JSON.stringify(l)}  ${JSON.stringify(head.usableTitle(l))} -> ${JSON.stringify(now.usableTitle(l))}`)
} finally {
  cleanup()
}
