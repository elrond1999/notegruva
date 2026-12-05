// Backfill `cleanAnalysis.hasFinalBarline` for files that don't have it yet.
//
// Walks every file with a cleaned blob, downloads it, runs detectFinalBarline,
// and merges the value into the existing cleanAnalysis JSONB. Idempotent —
// re-running only touches files where the field is still missing.
//
// Run for one note set:
//   cd apps/web && npx tsx --env-file=.env.local scripts/backfill-final-barlines.mts <noteSetId>
// Run for all sets:
//   cd apps/web && npx tsx --env-file=.env.local scripts/backfill-final-barlines.mts --all
//
// After a detector fix, add --recompute to re-detect files that already have
// the field (only changed values are written). The set's stored voice
// summary is not refreshed: re-run Analyse on the set afterwards.

import { detectFinalBarline } from "../../../packages/core/src/orient/final-barline.js"
import { getStorage } from "../src/lib/storage/index.js"

const recompute = process.argv.includes("--recompute")
const arg = process.argv.slice(2).find((a) => a !== "--recompute")
if (!arg) {
  console.error("usage: backfill-final-barlines.mts <noteSetId|--all> [--recompute]")
  process.exit(1)
}

const { db } = await import("../src/db/index.js")
const { files, noteSets } = await import("../src/db/schema.js")
const { eq, and, isNotNull, isNull } = await import("drizzle-orm")

interface Existing {
  imageType?: "sheet" | "cover"
  orientation?: number
  skewDeg?: number
  isBlank?: boolean
  crop?: { left: number; top: number; width: number; height: number }
  staffSystemCount?: number
  hasFinalBarline?: boolean
}

async function backfillSet(noteSetId: string): Promise<void> {
  const [set] = await db.select().from(noteSets).where(eq(noteSets.id, noteSetId))
  if (!set) {
    console.error(`note set ${noteSetId} not found`)
    return
  }
  const storage = getStorage(set.storageMode)

  const rows = await db
    .select({
      id: files.id,
      cleanedBlobUrl: files.cleanedBlobUrl,
      cleanAnalysis: files.cleanAnalysis,
    })
    .from(files)
    .where(
      and(eq(files.noteSetId, noteSetId), isNotNull(files.cleanedBlobUrl), isNull(files.ignoredAt)),
    )

  let updated = 0
  let skipped = 0
  let failed = 0
  for (const row of rows) {
    const existing = (row.cleanAnalysis as Existing | null) ?? {}
    if (typeof existing.hasFinalBarline === "boolean" && !recompute) {
      skipped += 1
      continue
    }
    try {
      const buf = await storage.read(row.id, "cleaned")
      const r = await detectFinalBarline(buf)
      if (existing.hasFinalBarline === r.hasFinalBarline) {
        skipped += 1
        continue
      }
      const next = { ...existing, hasFinalBarline: r.hasFinalBarline }
      await db
        .update(files)
        .set({ cleanAnalysis: next, updatedAt: new Date() })
        .where(eq(files.id, row.id))
      updated += 1
      process.stdout.write(r.hasFinalBarline ? "F" : ".")
    } catch (err) {
      failed += 1
      process.stdout.write("x")
      console.error(`\n  file ${row.id}: ${(err as Error).message}`)
    }
  }
  process.stdout.write("\n")
  console.log(
    `note set ${noteSetId} (${set.title ?? "untitled"}): updated=${updated}, skipped=${skipped}, failed=${failed}`,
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
