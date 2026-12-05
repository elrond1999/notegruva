// Backfill `note_sets.expected_instruments` with the source-tagged shape:
// each entry now carries `source: "overview" | "overview-variant" | "scan-only"`.
//
// For each set, this:
//   1. Treats existing entries with no `source` field as legacy `overview`.
//   2. Walks non-duplicate, non-ignored files and rebuilds variants and
//      scan-only entries from the current `files.assigned_instrument`
//      state via `computeExpectedWithVariants`.
//
// Idempotent — running it twice on the same set produces the same output.
//
// Run for one note set:
//   cd apps/web && npx tsx --env-file=.env.local scripts/backfill-expected-variants.mts <noteSetId>
// Run for all sets:
//   cd apps/web && npx tsx --env-file=.env.local scripts/backfill-expected-variants.mts --all

import {
  computeExpectedWithVariants,
  type ExpectedInstrument,
  type ScanInstrument,
} from "../src/lib/expected-variants.js"

type Clef = "treble" | "bass" | "c" | "percussion"

const arg = process.argv[2]
if (!arg) {
  console.error("usage: backfill-expected-variants.mts <noteSetId|--all>")
  process.exit(1)
}

const { db } = await import("../src/db/index.js")
const { files, noteSets } = await import("../src/db/schema.js")
const { eq, and, isNull } = await import("drizzle-orm")

async function backfillSet(noteSetId: string): Promise<void> {
  const [set] = await db
    .select({ id: noteSets.id, title: noteSets.title, expected: noteSets.expectedInstruments })
    .from(noteSets)
    .where(eq(noteSets.id, noteSetId))
  if (!set) {
    console.error(`note set ${noteSetId} not found`)
    return
  }

  const previous = (set.expected as ExpectedInstrument[] | null) ?? []

  const rows = await db
    .select({ assignedInstrument: files.assignedInstrument })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        isNull(files.duplicateOfId),
        isNull(files.ignoredAt),
      ),
    )

  const scans: ScanInstrument[] = []
  for (const r of rows) {
    const inst = r.assignedInstrument as {
      name?: string
      key?: string
      voice?: number
      clef?: Clef
      group?: string
    } | null
    if (!inst?.name) continue
    scans.push({
      name: inst.name,
      key: inst.key ?? "",
      voice: inst.voice ?? 1,
      ...(inst.clef ? { clef: inst.clef } : {}),
      group: inst.group ?? "",
    })
  }

  const next = computeExpectedWithVariants(previous, scans)

  await db
    .update(noteSets)
    .set({
      expectedInstruments: next.length > 0 ? next : null,
      updatedAt: new Date(),
    })
    .where(eq(noteSets.id, noteSetId))

  const overviewCount = next.filter((e) => e.source === "overview").length
  const variantCount = next.filter((e) => e.source === "overview-variant").length
  const scanOnlyCount = next.filter((e) => e.source === "scan-only").length
  console.log(
    `${noteSetId} (${set.title ?? "untitled"}): overview=${overviewCount}, variant=${variantCount}, scanOnly=${scanOnlyCount}`,
  )
}

if (arg === "--all") {
  const allSets = await db.select({ id: noteSets.id }).from(noteSets)
  console.log(`backfilling ${allSets.length} note sets`)
  for (const { id } of allSets) {
    await backfillSet(id)
  }
} else {
  await backfillSet(arg)
}
