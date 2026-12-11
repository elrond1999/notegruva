/**
 * A grouped printer batch for the music tests: note sets with titled pages
 * and unsorted pages with none, every page with a staff width, as batch
 * grouping leaves them. The "music" on a page is one of the invented tunes
 * of `packages/core/src/music/fixtures/made-up-tunes.json`.
 */
import { readFileSync } from "node:fs"
import { eq } from "drizzle-orm"
import { files, ingestBatchDocuments, ingestBatches, omrJobs, stageRuns } from "@/db/schema"
import { storeBarFacts } from "@/lib/bar-facts-store"
import { createId } from "@/lib/ids"
import { getStorage } from "@/lib/storage"
import { connectTestDb, seedFile, seedNoteSet } from "@/test/db"
import { parseBarFacts, type PageBarFacts } from "@notegruva/core/music"

export type Tune = "tune-a" | "tune-b" | "tune-c" | "tune-d"

const fixture = JSON.parse(
  readFileSync(new URL("../../../../packages/core/src/music/fixtures/made-up-tunes.json", import.meta.url), "utf8"),
) as { pages: Record<Tune, unknown>; scores: Record<string, number> }

/** What the study's Python scores a pair of tunes, with the four tunes as the pile. */
export const TUNE_SCORES = fixture.scores

export function tuneFacts(tune: Tune): PageBarFacts {
  const facts = parseBarFacts(fixture.pages[tune])
  if (facts === null) throw new Error(`fixture ${tune} is not bar facts`)
  return facts
}

const line = (text: string, height: number, centerY: number) => ({ text, height, centerY, centerX: 500 })

export interface SeededSet {
  id: string
  fileIds: string[]
}

export interface SeededBatch {
  batchId: string
  stagingId: string
  unsorted: string[]
  sets: SeededSet[]
  /** The tune printed on each page. */
  tunes: Map<string, Tune>
}

export interface MusicBatchSpec {
  orgId: string
  /** One unsorted page per tune. */
  unsorted: Tune[]
  /** Sets the batch's titled pages went to: one page per tune. */
  sets: Array<{
    title: string
    tunes: Tune[]
    /** Pages in the set by scan order: they print no title. */
    untitled?: Tune[]
    set?: Parameters<typeof seedNoteSet>[0]
  }>
  staffWidth?: number
  channel?: string
  /** A title the unsorted pages print large, as a part page does (a weak title). */
  unsortedTitle?: string
}

export async function seedMusicBatch(spec: MusicBatchSpec): Promise<SeededBatch> {
  const db = connectTestDb()
  const batchId = createId()
  const stagingId = await seedNoteSet({
    orgId: spec.orgId,
    title: "Skanning fra skriveren",
    ingestBatchId: batchId,
    storageMode: "local",
  })
  const tunes = new Map<string, Tune>()
  let sortOrder = 0
  const addPage = async (noteSetId: string, tune: Tune, title: string | null): Promise<string> => {
    sortOrder += 100
    const documentId = createId()
    await db.insert(ingestBatchDocuments).values({ id: documentId, batchId, name: "scan.pdf", size: 1, sortStart: sortOrder })
    const fileId = await seedFile({ noteSetId, status: "done", sortOrder })
    await db.update(files).set({ batchDocumentId: documentId }).where(eq(files.id, fileId))
    // A page with a title prints it large at the top; one with none has a
    // dynamic as its largest line.
    const lines = title === null ? [line("mp", 30, 120), line("Trumpet in Bb", 20, 60)] : [line(title, 40, 90), line("Trumpet in Bb", 20, 50)]
    await db.insert(stageRuns).values({
      id: createId(),
      stage: "extract",
      fileId,
      noteSetId,
      status: "done",
      result: {
        ocrText: lines.map((l) => l.text).join("\n"),
        lines,
        rawLines: lines,
        pageHeight: 1000,
        staffWidth: spec.staffWidth ?? 0.8,
      },
    })
    tunes.set(fileId, tune)
    return fileId
  }

  const sets: SeededSet[] = []
  for (const s of spec.sets) {
    const id = await seedNoteSet({ orgId: spec.orgId, title: s.title, pipelineStatus: "done", storageMode: "local", ...s.set })
    const fileIds: string[] = []
    for (const tune of s.tunes) fileIds.push(await addPage(id, tune, s.title))
    for (const tune of s.untitled ?? []) fileIds.push(await addPage(id, tune, null))
    sets.push({ id, fileIds })
  }
  const unsorted: string[] = []
  for (const tune of spec.unsorted) unsorted.push(await addPage(stagingId, tune, spec.unsortedTitle ?? null))

  await db.insert(ingestBatches).values({
    id: batchId,
    orgId: spec.orgId,
    channel: spec.channel ?? "sftp",
    status: "grouped",
    quietAt: new Date(),
    closedAt: new Date(),
    groupedAt: new Date(),
    stagingNoteSetId: stagingId,
    unsortedPages: unsorted.length,
    outcome: sets.map((s) => ({ noteSetId: s.id, kind: "new" })),
  })
  return { batchId, stagingId, unsorted, sets, tunes }
}

/** What the OMR service does for every page that waits: reads it, stores its bar facts. */
export async function readWaitingPages(batch: SeededBatch, ...earlier: SeededBatch[]): Promise<number> {
  const db = connectTestDb()
  const waiting = await db.select({ fileId: omrJobs.fileId }).from(omrJobs).where(eq(omrJobs.status, "pending"))
  for (const { fileId } of waiting) {
    const tune = [batch, ...earlier].map((b) => b.tunes.get(fileId)).find((t) => t !== undefined)
    if (tune === undefined) throw new Error("a page outside the batch was queued")
    await storeBarFacts(fileId, tuneFacts(tune), getStorage("local"))
    await db.update(omrJobs).set({ status: "done" }).where(eq(omrJobs.fileId, fileId))
  }
  return waiting.length
}
