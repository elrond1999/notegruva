/**
 * Spike: run detectMeasureCount + readRestMultipliers on every cleaned page
 * of a note set and group the per-page totals by voice, with a cross-voice
 * median and LOW/HIGH outlier flags. Used to evaluate whether the total
 * measure count ("takter") is a better completeness signal than staff count.
 *
 * Status: shelved. Detectors are not wired into the pipeline. See
 * docs/ideas/measure-count-completeness.md for the precision gaps that need
 * closing before this could replace or supplement voice-completeness.ts.
 *
 * Usage: tsx scripts/spike-measure-count.ts <noteSetId>
 *
 * Reads from local dev blobs and shells out to psql for the file list.
 */

import { readFile } from "node:fs/promises"
import { execFileSync } from "node:child_process"
import path from "node:path"
import { detectMeasureCount } from "../packages/core/src/orient/measure-count.ts"
import { readRestMultipliers } from "../packages/core/src/orient/rest-multipliers.ts"

async function main(): Promise<void> {
  const noteSetId = process.argv[2]
  if (!noteSetId) {
    console.error("Usage: tsx scripts/spike-measure-count.ts <noteSetId>")
    process.exit(1)
  }

  const envPath = path.join(import.meta.dirname, "../apps/web/.env.local")
  const envContents = await readFile(envPath, "utf-8")
  const dbMatch = envContents.match(/^DATABASE_URL=(.+)$/m)
  if (!dbMatch) {
    console.error("DATABASE_URL not found in apps/web/.env.local")
    process.exit(1)
  }
  const databaseUrl = dbMatch[1].replace(/^['"]|['"]$/g, "")

  const query = `
    SELECT id, original_name, cleaned_blob_url, assigned_instrument::text
    FROM files
    WHERE note_set_id = '${noteSetId}'
      AND duplicate_of_id IS NULL
      AND ignored_at IS NULL
      AND page_category = 'instrument'
      AND cleaned_blob_url IS NOT NULL
    ORDER BY sort_order, id
  `

  const raw = execFileSync(
    "psql",
    [databaseUrl, "-A", "-F", "|", "-t", "-c", query],
    { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 },
  )

  interface FileRow {
    id: string
    originalName: string
    cleanedBlobUrl: string
    instrument: {
      name?: string
      key?: string
      voice?: number
      clef?: string
      pageIndex?: number
    } | null
  }

  const rows: FileRow[] = []
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue
    const parts = line.split("|")
    if (parts.length < 4) continue
    const id = parts[0]
    const originalName = parts[1]
    const cleanedBlobUrl = parts[2]
    const instJson = parts.slice(3).join("|").trim()
    let instrument: FileRow["instrument"] = null
    if (instJson && instJson !== "") {
      try {
        instrument = JSON.parse(instJson)
      } catch (err) {
        console.warn(`Failed to parse instrument for ${id}: ${err}`)
      }
    }
    rows.push({ id, originalName, cleanedBlobUrl, instrument })
  }

  const localBlobDir = path.join(import.meta.dirname, "../data/blobs/development")

  interface PageStat {
    id: string
    pageIndex: number | undefined
    bars: number
    rests: number
    staves: number
    /** Sum of multipliers across detected rests, treating unread ones as 1. */
    restMeasureBonus: number
    /** Number of rests whose multiplier we could not read. */
    unreadRests: number
  }

  interface VoiceTotal {
    slot: string
    pages: PageStat[]
  }

  const voiceTotals = new Map<string, VoiceTotal>()

  for (const row of rows) {
    if (!row.instrument || !row.cleanedBlobUrl) continue
    if (!row.cleanedBlobUrl.startsWith("local:///")) {
      console.warn(`Skipping ${row.id}: not local (${row.cleanedBlobUrl})`)
      continue
    }
    const inst = row.instrument
    const relative = row.cleanedBlobUrl.slice("local:///".length)
    const filePath = path.join(localBlobDir, relative)
    const buf = await readFile(filePath)
    const result = await detectMeasureCount(buf)
    const multipliers = await readRestMultipliers(buf, result)

    let restMeasureBonus = 0
    let unreadRests = 0
    for (const m of multipliers) {
      if (m.count !== null) restMeasureBonus += m.count - 1
      else unreadRests++
    }

    const slot = `${inst.name ?? "?"}|${inst.key ?? ""}|${inst.voice ?? 1}|${inst.clef ?? ""}`
    let entry = voiceTotals.get(slot)
    if (!entry) {
      entry = { slot, pages: [] }
      voiceTotals.set(slot, entry)
    }
    entry.pages.push({
      id: row.id.slice(0, 8),
      pageIndex: inst.pageIndex,
      bars: result.totalBarlines,
      rests: result.totalRestBlocks,
      staves: result.staffCount,
      restMeasureBonus,
      unreadRests,
    })
  }

  const grouped = [...voiceTotals.values()].sort((a, b) =>
    a.slot.localeCompare(b.slot),
  )

  // Compute totals first so we can use the cross-voice median to flag
  // outliers in the per-row output.
  interface VoiceSummary {
    slot: string
    pages: PageStat[]
    staves: number
    bars: number
    rests: number
    unread: number
    total: number
  }
  const summaries: VoiceSummary[] = grouped.map((v) => {
    v.pages.sort(
      (a, b) =>
        (a.pageIndex ?? 1) - (b.pageIndex ?? 1) || a.id.localeCompare(b.id),
    )
    const staves = v.pages.reduce((s, p) => s + p.staves, 0)
    const bars = v.pages.reduce((s, p) => s + p.bars, 0)
    const rests = v.pages.reduce((s, p) => s + p.rests, 0)
    const totalBonus = v.pages.reduce((s, p) => s + p.restMeasureBonus, 0)
    const unread = v.pages.reduce((s, p) => s + p.unreadRests, 0)
    return {
      slot: v.slot,
      pages: v.pages,
      staves,
      bars,
      rests,
      unread,
      total: bars + totalBonus,
    }
  })

  const sortedTotals = [...summaries.map((s) => s.total)].sort((a, b) => a - b)
  const median =
    sortedTotals.length === 0
      ? 0
      : sortedTotals[Math.floor(sortedTotals.length / 2)]
  const LOW_FACTOR = 0.6
  const HIGH_FACTOR = 1.5

  console.log(`\nMeasure-count spike — note set ${noteSetId}`)
  console.log(
    `Median total across ${summaries.length} voices: ${median} measures`,
  )
  console.log(
    `Flagging voices outside [${Math.round(median * LOW_FACTOR)}, ${Math.round(median * HIGH_FACTOR)}]\n`,
  )
  console.log(
    "voice".padEnd(42),
    "pages",
    "stavesΣ",
    "barsΣ",
    "restΣ",
    "totalΣ",
    "?",
    "flag",
    "  per-page (idx/staves/bars/rests/total)",
  )
  for (const s of summaries) {
    const ratio = median > 0 ? s.total / median : 1
    const lowFlag = ratio < LOW_FACTOR
    const highFlag = ratio > HIGH_FACTOR
    const flag = lowFlag ? "LOW " : highFlag ? "HIGH" : "    "
    const detail = s.pages
      .map((p) => {
        const t = p.bars + p.restMeasureBonus
        return `${p.pageIndex ?? "?"}/${p.staves}/${p.bars}/${p.rests}/${t}`
      })
      .join("  ")
    console.log(
      s.slot.padEnd(42),
      String(s.pages.length).padStart(5),
      String(s.staves).padStart(7),
      String(s.bars).padStart(6),
      String(s.rests).padStart(5),
      String(s.total).padStart(6),
      String(s.unread).padStart(2),
      flag,
      " " + detail,
    )
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
