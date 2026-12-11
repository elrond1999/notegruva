/**
 * The OMR service answers for a page it claimed: the page's bar facts, or
 * that reading failed (docs/spec, *OMR service (Fly app)*). The bar facts
 * are checked and stored as a blob, the page's cost row is written, and when
 * this was the last page its batch waited for, the music pass makes its
 * verdicts (lib/music-pass.ts).
 *
 * Bar facts are a copy of the notes: nothing here logs the body.
 */
import { db } from "@/db/index"
import { files } from "@/db/schema"
import { storageOfFile, storeBarFacts } from "@/lib/bar-facts-store"
import { logger } from "@/lib/log"
import { omrMachine, recordOmrPage, reportedMs } from "@/lib/metrics/omr"
import { finishMusicPassIfRead } from "@/lib/music-pass"
import { rejectUnlessOmr } from "@/lib/omr-auth"
import { completeOmrJob, isClaimed } from "@/lib/omr-jobs"
import { parseBarFacts } from "@notegruva/core/music"
import { eq } from "drizzle-orm"

const log = logger("ingest")

/** A failure is named by the kind of error only (a class name): free text
 *  from the reader could quote what it read. */
function failureName(value: unknown): string {
  return typeof value === "string" && /^[A-Za-z0-9_.]{1,60}$/.test(value) ? value : "unknown"
}

async function store(fileId: string, bars: unknown): Promise<string | null> {
  const facts = parseBarFacts(bars)
  if (facts === null) return "bad_bar_facts"
  const storage = await storageOfFile(fileId)
  if (storage === null) return "page_gone"
  try {
    await storeBarFacts(fileId, facts, storage)
    return null
  } catch {
    return "store_failed"
  }
}

export async function POST(request: Request) {
  const denied = rejectUnlessOmr(request)
  if (denied) return denied
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const fileId = body?.fileId
  if (body === null || typeof fileId !== "string") return Response.json({ error: "Missing fileId" }, { status: 400 })
  // Only a page that is handed out can be answered for: a second answer, or
  // one for a page never claimed, changes nothing.
  if (!(await isClaimed(fileId))) return Response.json({ error: "Not claimed" }, { status: 409 })

  const failure = "error" in body ? failureName(body.error) : await store(fileId, body.bars)
  const batchId = await completeOmrJob(fileId, failure)
  if (batchId === null) return Response.json({ error: "Not claimed" }, { status: 409 })

  const [page] = await db.select({ noteSetId: files.noteSetId }).from(files).where(eq(files.id, fileId))
  recordOmrPage({
    fileId,
    noteSetId: page?.noteSetId ?? null,
    durationMs: reportedMs(body.durationMs),
    failed: failure !== null,
    machine: omrMachine(body.machine),
  })
  await finishMusicPassIfRead(batchId).catch((err: unknown) => {
    // The sweep makes the verdicts later (lib/music-pass.ts, `sweepMusicPass`).
    log.warn("music pass failed after the last page", { batchId, error: err instanceof Error ? err.message : String(err) })
  })
  return Response.json({ ok: true, stored: failure === null })
}
