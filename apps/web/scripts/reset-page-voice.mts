// Take a voice a person gave a page off again, and hand the page back to the
// analysis: the same write as `resetFileToAuto` (notesett/[id]/actions.ts),
// which no screen offers. For undoing a voice put on a page by mistake. The
// page is then as analysis left it before the person touched it, so a page
// that had no voice goes back under "Ukategorisert". "Flytt til
// Ukategorisert" in the app is not the same: it marks the page as taken off
// its voice by a person, which later analysis respects.
//
// Only pages of the given set whose voice a person set (`manual`) are
// touched. The set's stored voice summary is refreshed. No analysis is
// started and no email is sent. A dry run by default:
//
//   cd apps/web && npx tsx --env-file=.env.local scripts/reset-page-voice.mts <noteSetId> <fileId> [<fileId> ...]
//   cd apps/web && npx tsx --env-file=.env.local scripts/reset-page-voice.mts <noteSetId> <fileId> [<fileId> ...] --write

const write = process.argv.includes("--write")
const [noteSetId, ...fileIds] = process.argv.slice(2).filter((a) => a !== "--write")
if (!noteSetId || fileIds.length === 0) {
  console.error("usage: reset-page-voice.mts <noteSetId> <fileId> [<fileId> ...] [--write]")
  process.exit(1)
}

const { db } = await import("../src/db/index.js")
const { files, noteSets } = await import("../src/db/schema.js")
const { and, eq, inArray } = await import("drizzle-orm")
const { refreshVoiceSummary } = await import("../src/lib/voice-summary.js")

const [set] = await db
  .select({ id: noteSets.id, title: noteSets.title, voiceSummary: noteSets.voiceSummary })
  .from(noteSets)
  .where(eq(noteSets.id, noteSetId))
if (!set) {
  console.error(`note set ${noteSetId} not found`)
  process.exit(1)
}

// The guard, used for the read and for the write: this set, these pages, and
// only where a person set the voice.
const guard = and(
  eq(files.noteSetId, noteSetId),
  inArray(files.id, fileIds),
  eq(files.assignedInstrumentSource, "manual"),
)

const rows = await db
  .select({
    id: files.id,
    originalName: files.originalName,
    pageCategory: files.pageCategory,
    pageCategorySource: files.pageCategorySource,
    assignedInstrument: files.assignedInstrument,
    assignedInstrumentSource: files.assignedInstrumentSource,
    voiceUnassignedAt: files.voiceUnassignedAt,
  })
  .from(files)
  .where(guard)

console.log(`${set.title} (${set.id})`)
console.log(`stored summary now: ${JSON.stringify(set.voiceSummary)}`)
for (const id of fileIds) {
  const row = rows.find((r) => r.id === id)
  console.log(
    row
      ? `  ${row.id}  ${row.originalName}: ${JSON.stringify(row.assignedInstrument)} (category ${row.pageCategory}, set by ${row.pageCategorySource})`
      : `  ${id}  skipped: not in this set, or its voice was not set by a person`,
  )
}
if (rows.length === 0) {
  console.log("nothing to reset")
  process.exit(0)
}
if (!write) {
  console.log(`dry run: ${rows.length} page(s) would lose the voice a person gave. Add --write to store it.`)
  process.exit(0)
}

const changed = await db
  .update(files)
  .set({
    pageCategory: null,
    pageCategorySource: null,
    assignedInstrument: null,
    assignedInstrumentSource: null,
    voiceUnassignedAt: null,
    updatedAt: new Date(),
  })
  .where(guard)
  .returning({ id: files.id })
const summary = await refreshVoiceSummary(noteSetId)
console.log(`reset ${changed.length} page(s): ${changed.map((r) => r.id).join(", ")}`)
console.log(`stored summary after: ${JSON.stringify(summary)}`)
process.exit(0)
