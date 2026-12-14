// Seed one approved note set to upload to the fake Styreportalen
// (`STYREPORTALEN_FAKE=1`, src/lib/external/fake-portal.ts). Its pages are
// blank images, not sheet music, so screenshots of it are fine. Three voices:
// clarinet 1 has one of two pages approved (`pages-left-out`), clarinet 2 is
// approved, flute 1 has none (`not-approved`).
//
// Run from apps/web (the `@/` imports resolve there), against `pnpm dev:db`,
// with the org id of the user signed in to localhost:3000 and the same blob
// folder the app uses:
//   DATABASE_URL=postgresql://postgres@127.0.0.1:<port>/postgres \
//   DEFAULT_STORAGE_MODE=local LOCAL_BLOB_DIR=<dir> \
//     pnpm exec tsx scripts/with-local-db.mts scripts/seed-fake-upload-set.mts <orgId>
//
// Prints the new set's id. The blob folder name comes from BLOB_PATH_PREFIX,
// which `.env.local` sets for the app; it is read from there when unset here,
// or the app would not find the pages.

import { readFileSync } from "node:fs"

const orgId = process.argv[2]
// `DEFAULT_STORAGE_MODE=remote` (with a test BLOB_PATH_PREFIX) puts the blank
// pages in the real bucket, to check signed image links end to end.
const mode = process.env.DEFAULT_STORAGE_MODE === "remote" ? "remote" : "local"
if (!orgId) {
  console.error("usage: seed-fake-upload-set.mts <orgId>")
  process.exit(1)
}
if (!process.env.BLOB_PATH_PREFIX) {
  const line = readFileSync(".env.local", "utf8").match(/^BLOB_PATH_PREFIX=(.*)$/m)
  if (line) process.env.BLOB_PATH_PREFIX = line[1].replace(/^"|"$/g, "")
}

const { db } = await import("../src/db/index.js")
const { files, noteSets } = await import("../src/db/schema.js")
const { eq } = await import("drizzle-orm")
const { createId } = await import("../src/lib/ids.js")
const { getStorage } = await import("../src/lib/storage/index.js")
const { refreshVoiceSummary } = await import("../src/lib/voice-summary.js")
const sharp = (await import("sharp")).default

const pages = [
  { name: "clarinet", key: "Bb", voice: 1, approved: true },
  { name: "clarinet", key: "Bb", voice: 1, approved: false },
  { name: "clarinet", key: "Bb", voice: 2, approved: true },
  { name: "flute", key: "C", voice: 1, approved: false },
]

const noteSetId = createId()
await db.insert(noteSets).values({
  id: noteSetId,
  orgId,
  title: "Falsk testsett",
  pipelineStatus: "done",
  storageMode: mode,
})
const storage = getStorage(mode)
for (const [i, p] of pages.entries()) {
  const id = createId()
  const png = await sharp({
    create: { width: 400, height: 560, channels: 3, background: "#f4f1ea" },
  })
    .png()
    .toBuffer()
  await db.insert(files).values({
    id,
    noteSetId,
    originalName: `side-${i + 1}.png`,
    mimeType: "image/png",
    fileSize: png.length,
    status: "done",
    sortOrder: i,
  })
  const cleanedBlobUrl = await storage.upload(id, "cleaned", png)
  await db
    .update(files)
    .set({
      cleanedBlobUrl,
      pageCategory: "instrument",
      pageCategorySource: "manual",
      assignedInstrument: { name: p.name, key: p.key, voice: p.voice },
      assignedInstrumentSource: "manual",
      pageApprovedAt: p.approved ? new Date() : null,
    })
    .where(eq(files.id, id))
}
await refreshVoiceSummary(noteSetId)
// After the pages, or the sign-off counts as stale.
await db
  .update(noteSets)
  .set({ approvedAt: new Date(Date.now() + 1000), approvedBy: "fake@example.invalid" })
  .where(eq(noteSets.id, noteSetId))
console.log(noteSetId)
process.exit(0)
