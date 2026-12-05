// Simulate the per-voice structural-completeness heuristic on a note set,
// reading staff counts already persisted to `cleanAnalysis.staffSystemCount`
// (run scripts/backfill-staff-counts.mts first on existing sets).
//
// Run: cd apps/web && npx tsx --env-file=.env.local scripts/simulate-completeness.mts <noteSetId>

import {
  computeStaffShortThreshold,
  isVoiceStructurallyShort,
} from "../src/app/notesett/[id]/_components/voice-completeness.js"

const NOTE_SET_ID = process.argv[2]
if (!NOTE_SET_ID) {
  console.error("usage: simulate-completeness.mts <noteSetId>")
  process.exit(1)
}

const { db } = await import("../src/db/index.js")
const { files } = await import("../src/db/schema.js")
const { eq } = await import("drizzle-orm")

type Inst = { name: string; key: string; voice: number; pageIndex?: number }
type Existing = { staffSystemCount?: number }

const allFiles = await db.select().from(files).where(eq(files.noteSetId, NOTE_SET_ID))

const byVoice = new Map<string, { pages: number; totalStaves: number; hasStaffData: boolean }>()
for (const f of allFiles) {
  if (f.pageCategory !== "instrument") continue
  if (f.duplicateOfId || f.ignoredAt) continue
  const inst = f.assignedInstrument as Inst | null
  if (!inst) continue
  const staff = ((f.cleanAnalysis as Existing | null)?.staffSystemCount ?? 0)
  const key = `${inst.name}|${inst.key}|${inst.voice}`
  const existing = byVoice.get(key)
  if (existing) {
    existing.pages += 1
    existing.totalStaves += staff
    existing.hasStaffData ||= staff > 0
  } else {
    byVoice.set(key, { pages: 1, totalStaves: staff, hasStaffData: staff > 0 })
  }
}

const inputs = [...byVoice.values()].map((v) => ({
  totalStaves: v.totalStaves,
  hasStaffData: v.hasStaffData,
}))
const threshold = computeStaffShortThreshold(inputs)
console.log(`threshold = ${threshold === null ? "n/a" : threshold.toFixed(1)} staves`)

for (const [key, v] of [...byVoice.entries()].sort()) {
  const flagged = isVoiceStructurallyShort(
    { totalStaves: v.totalStaves, hasStaffData: v.hasStaffData },
    threshold,
  )
  const marker = flagged ? "  ⚠ FLAGGED" : ""
  console.log(
    `${key.padEnd(40)} pages=${v.pages}  totalStaves=${v.totalStaves}${marker}`,
  )
}
