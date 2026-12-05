/**
 * Compose a single-voice PDF for a note set so we can hand it to the
 * portal manually. Mirrors the bucketing logic in
 * `apps/web/src/lib/external/styreportalen/portal-sink.ts` so the output
 * matches what the ingest would have sent for that voice.
 *
 * Usage:
 *   pnpm --filter @notegruva/web exec tsx ../../scripts/dump-one-voice-pdf.ts <noteSetId> [voiceIndex]
 *
 * voiceIndex defaults to 0 (first instrument bucket by sortOrder).
 */
import { writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { db } from "@/db/index"
import { files as filesTable, noteSets } from "@/db/schema"
import { getStorage } from "@/lib/storage"
import { assemblePdf } from "@/lib/external/pdf-assemble"
import {
  buildNotefilFilename,
  formatVoiceLabel,
} from "@/lib/external/styreportalen/voice-label"
import type { AssignedInstrument } from "@/app/_components/types"
import { and, asc, eq, isNull } from "drizzle-orm"

async function main(): Promise<void> {
  const noteSetId = process.argv[2]
  const voiceIndex = process.argv[3] ? parseInt(process.argv[3], 10) : 0
  if (!noteSetId) {
    console.error("usage: tsx dump-one-voice-pdf.ts <noteSetId> [voiceIndex]")
    process.exit(1)
  }

  const ns = await db.query.noteSets.findFirst({ where: eq(noteSets.id, noteSetId) })
  if (!ns) {
    console.error(`noteset ${noteSetId} not found`)
    process.exit(1)
  }
  console.log(`noteset: "${ns.title}" storage=${ns.storageMode}`)

  const rows = await db
    .select({
      id: filesTable.id,
      pageCategory: filesTable.pageCategory,
      assignedInstrument: filesTable.assignedInstrument,
      sortOrder: filesTable.sortOrder,
    })
    .from(filesTable)
    .where(
      and(
        eq(filesTable.noteSetId, noteSetId),
        isNull(filesTable.duplicateOfId),
        isNull(filesTable.ignoredAt),
      ),
    )
    .orderBy(asc(filesTable.sortOrder))

  // Bucket instrument files by assignedInstrument exactly like portal-sink.ts.
  const buckets = new Map<string, typeof rows>()
  const order: string[] = []
  for (const f of rows) {
    if (f.pageCategory !== "instrument") continue
    const a = f.assignedInstrument as AssignedInstrument | null
    if (!a) continue
    const k = [a.group ?? "", a.name ?? "", a.key ?? "", a.voice ?? 0].join("|")
    if (!buckets.has(k)) {
      buckets.set(k, [])
      order.push(k)
    }
    buckets.get(k)!.push(f)
  }

  console.log(`found ${order.length} voice buckets`)
  if (voiceIndex < 0 || voiceIndex >= order.length) {
    console.error(`voiceIndex ${voiceIndex} out of range (0..${order.length - 1})`)
    process.exit(1)
  }
  const key = order[voiceIndex]
  const files = buckets.get(key)!.sort((a, b) => a.sortOrder - b.sortOrder)
  const sample = files[0].assignedInstrument as AssignedInstrument

  const filename = buildNotefilFilename(formatVoiceLabel(sample))
  const outPath = join(homedir(), "Desktop", `${filename}.pdf`)

  console.log(`bucket: ${key}`)
  console.log(`pages: ${files.length}`)
  console.log(`filename: ${filename}.pdf`)

  const storage = getStorage(ns.storageMode as "local" | "remote")
  const pngs: Buffer[] = []
  for (const f of files) pngs.push(await storage.read(f.id, "cleaned"))

  const pdf = await assemblePdf(pngs.map((png) => ({ png })))
  await writeFile(outPath, pdf)
  console.log(`\nwrote ${outPath}`)
  console.log(`bytes: ${pdf.length}`)
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
