// Fetch the debug bundle a failed Styreportalen sync (or voice check) left
// behind, unpack it and print what broke. See
// docs/specs/third-party-ingest-styreportalen.md#debugging-a-failed-sync.
//
//   npx tsx --env-file=apps/web/.env.local apps/web/scripts/sync-debug.mts <noteSetId>
//   npx tsx --env-file=apps/web/.env.local apps/web/scripts/sync-debug.mts --bundle <bundleId>
//   npx tsx --env-file=apps/web/.env.local apps/web/scripts/sync-debug.mts --latest
//   ... add --open to open the trace in Playwright's trace viewer
//
// A note set id reads `note_sets.external_ingest_error.bundleId` (the last
// failed sync). A voice-check failure is not on a note set: take its
// `bundleId` from the Sentry event (area `external-voices`) and pass --bundle.
// --latest takes the note set whose sync failed most recently (handy when all
// you have is the Sentry alert email, which shows neither id).
//
// The bundle lands in data/sync-debug/<bundleId>/ (gitignored): info.json,
// screenshot.png, page.aria.yml, page.html, trace.zip. Bundles are swept
// after 30 days. `pnpm env:pull` gives the prod DB and bucket; the bundle is
// read from the storage mode DEFAULT_STORAGE_MODE names, like the app writes it.

import { spawn } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { desc, eq } from "drizzle-orm"

const args = process.argv.slice(2)
const open = args.includes("--open")
const latest = args.includes("--latest")
const bundleFlag = args.indexOf("--bundle")
const positional = args.filter((a, i) => !a.startsWith("--") && (bundleFlag < 0 || i !== bundleFlag + 1))

async function bundleIdFor(noteSetId: string): Promise<string> {
  const { db } = await import("../src/db/index.js")
  const { noteSets } = await import("../src/db/schema.js")
  const row = await db.query.noteSets.findFirst({
    where: eq(noteSets.id, noteSetId),
    columns: { externalIngestStatus: true, externalIngestError: true },
  })
  if (!row) throw new Error(`No note set ${noteSetId}`)
  const error = row.externalIngestError as Record<string, unknown> | null
  console.log(`status: ${row.externalIngestStatus}`)
  if (error) console.log(`error:  ${error.code}: ${error.message}`)
  if (!error || typeof error.bundleId !== "string") {
    throw new Error("No debug bundle on this note set (no failed sync since bundles were added)")
  }
  return error.bundleId
}

/** The note set whose sync failed last, by when it was queued. */
async function latestFailed(): Promise<string> {
  const { db } = await import("../src/db/index.js")
  const { noteSets } = await import("../src/db/schema.js")
  const row = await db.query.noteSets.findFirst({
    where: eq(noteSets.externalIngestStatus, "failed"),
    orderBy: desc(noteSets.externalIngestQueuedAt),
    columns: { id: true, title: true },
  })
  if (!row) throw new Error("No note set with a failed sync")
  console.log(`note set: ${row.id} (${row.title})`)
  return row.id
}

const bundleId =
  bundleFlag >= 0
    ? args[bundleFlag + 1]
    : latest
      ? await bundleIdFor(await latestFailed())
      : positional[0]
        ? await bundleIdFor(positional[0])
        : null
if (!bundleId) {
  console.error("usage: sync-debug.mts <noteSetId> | --bundle <bundleId> | --latest [--open]")
  process.exit(1)
}

const { getDefaultStorageMode, getStorage } = await import("../src/lib/storage/index.js")
const { readZip } = await import("../src/lib/external/zip.js")
const zip = await getStorage(getDefaultStorageMode()).read(bundleId, "external-debug", 120_000)

const dir = resolve(import.meta.dirname, "../../../data/sync-debug", bundleId)
await mkdir(dir, { recursive: true })
for (const [name, content] of readZip(zip)) await writeFile(join(dir, name), content)

const info = JSON.parse(readZip(zip).get("info.json")?.toString("utf8") ?? "{}") as {
  kind?: string
  at?: string
  step?: string | null
  fileIndex?: number | null
  total?: number | null
  url?: string | null
  title?: string | null
  error?: { name?: string; code?: string; message?: string; stack?: string }
  consoleTail?: string[]
}
const voice = info.fileIndex ? ` (voice ${info.fileIndex}/${info.total})` : ""
console.log(`
${info.kind} failed at ${info.at}
step:   ${info.step ?? "?"}${voice}
url:    ${info.url ?? "?"}  (${info.title ?? ""})
error:  ${info.error?.code ?? info.error?.name}: ${info.error?.message}

${info.error?.stack?.split("\n").slice(0, 8).join("\n") ?? ""}

console (last 5):
${(info.consoleTail ?? []).slice(-5).join("\n") || "(none)"}

files in ${dir}`)

if (open) {
  spawn("npx", ["playwright", "show-trace", join(dir, "trace.zip")], { stdio: "inherit" })
} else {
  console.log(`open the trace: npx playwright show-trace ${join(dir, "trace.zip")}`)
  process.exit(0)
}
