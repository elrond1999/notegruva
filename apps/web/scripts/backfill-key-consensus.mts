// Apply key-consensus reconciliation to already-analyzed note sets.
// Inherits a sibling page's key for files whose OCR header dropped it
// (e.g. page-2 running header "1st Alto Saxophone - 2" without "Eb").
//
// Run for one set:
//   cd apps/web && npx tsx --env-file=.env.local scripts/backfill-key-consensus.mts <noteSetId>
// Run for all sets:
//   cd apps/web && npx tsx --env-file=.env.local scripts/backfill-key-consensus.mts --all

import { reconcileKeysWithinVoice } from "../src/lib/key-consensus.js"

const arg = process.argv[2]
if (!arg) {
  console.error("usage: backfill-key-consensus.mts <noteSetId|--all>")
  process.exit(1)
}

const { db } = await import("../src/db/index.js")
const { files, noteSets } = await import("../src/db/schema.js")
const { eq, and, isNull } = await import("drizzle-orm")

type StoredInst = {
  name?: string
  key?: string
  voice?: number
  clef?: string
  group?: string
  pageIndex?: number
}

async function backfillSet(noteSetId: string): Promise<void> {
  const [set] = await db.select().from(noteSets).where(eq(noteSets.id, noteSetId))
  if (!set) {
    console.error(`note set ${noteSetId} not found`)
    return
  }

  const rows = await db
    .select({
      id: files.id,
      assignedInstrument: files.assignedInstrument,
      assignedInstrumentSource: files.assignedInstrumentSource,
    })
    .from(files)
    .where(
      and(
        eq(files.noteSetId, noteSetId),
        isNull(files.duplicateOfId),
        isNull(files.ignoredAt),
      ),
    )

  const inputs = []
  for (const r of rows) {
    const inst = r.assignedInstrument as StoredInst | null
    if (!inst?.name) continue
    inputs.push({
      fileId: r.id,
      name: inst.name,
      key: inst.key ?? "",
      voice: inst.voice ?? 1,
      ...(inst.clef !== undefined ? { clef: inst.clef } : {}),
      isManual: r.assignedInstrumentSource === "manual",
    })
  }

  const updates = reconcileKeysWithinVoice(inputs)
  for (const u of updates) {
    const row = rows.find((r) => r.id === u.fileId)
    if (!row) continue
    const inst = row.assignedInstrument as StoredInst
    await db
      .update(files)
      .set({
        assignedInstrument: { ...inst, key: u.newKey },
        updatedAt: new Date(),
      })
      .where(eq(files.id, u.fileId))
    console.log(
      `  ${u.fileId}  ${inst.name} v${inst.voice ?? 1}: "" → "${u.newKey}"`,
    )
  }
  console.log(
    `note set ${noteSetId} (${set.title ?? "untitled"}): ${updates.length} file(s) updated`,
  )
}

if (arg === "--all") {
  const allSets = await db.select({ id: noteSets.id }).from(noteSets)
  console.log(`backfilling key consensus across ${allSets.length} note sets`)
  for (const { id } of allSets) {
    await backfillSet(id)
  }
} else {
  await backfillSet(arg)
}
