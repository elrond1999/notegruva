/**
 * How matching by music did in a period (docs/spec, *Matching by music* →
 * *How we know if it is right*): what was read, what the pass did with it,
 * how often a person disagreed, and what the reading cost. Read by
 * `pnpm ops music-report`. Counts and amounts only.
 */
import { sql } from "drizzle-orm"
import { db, rowsOf } from "@/db/index"
import type { CostWindow } from "@/lib/metrics/cost-window"
import { readNoteSetCosts } from "@/lib/metrics/note-set-cost"

export interface MusicReport {
  /** Pages the OMR service answered for, and how many of those it could not read. */
  pagesRead: number
  pagesFailed: number
  readSec: number
  /** Pages the pass put in a set by itself. */
  placed: number
  /** Of those, pages that are no longer in that set: a person moved them. */
  placedMovedOut: number
  /** Pages whose match was left as a suggestion. */
  suggested: number
  /** Pages of music suggestions a person took ("Legg i") and refused ("Ikke her"). */
  suggestionsTaken: number
  suggestionsRefused: number
  /** The OMR machine: boots, its life, and what the reading cost with its overhead. */
  machineBoots: number
  machineLifeSec: number
  costUsd: number
}

const num = (v: unknown): number => Number(v) || 0

export async function readMusicReport(window: CostWindow): Promise<MusicReport> {
  const from = sql`${window.from.toISOString()}::timestamptz`
  const to = sql`${window.to.toISOString()}::timestamptz`

  const [read] = rowsOf<{ pages: number; failed: number; ms: number }>(
    await db.execute(sql`
      select count(*) as pages, count(*) filter (where not success) as failed, coalesce(sum(duration_ms), 0) as ms
      from stage_timings
      where stage = 'omr.page' and recorded_at >= ${from} and recorded_at < ${to}
    `),
  )
  // A match is written once, when its batch is scored. A placed page that is
  // in another set now was moved by a person: nothing else moves a placed page
  // (a set merged away takes its match rows with it).
  const [matches] = rowsOf<{ placed: number; moved_out: number; suggested: number }>(
    await db.execute(sql`
      select count(*) filter (where mm.placed_at is not null) as placed,
             count(*) filter (where mm.placed_at is not null and f.note_set_id <> mm.note_set_id) as moved_out,
             count(*) filter (where mm.placed_at is null) as suggested
      from music_matches mm join files f on f.id = mm.file_id
      where mm.created_at >= ${from} and mm.created_at < ${to}
    `),
  )
  // What a person did with a music suggestion is in the action log
  // (`from: "music"`, app/filer/actions.ts), counted in pages.
  const [answers] = rowsOf<{ taken: number; refused: number }>(
    await db.execute(sql`
      select coalesce(sum(jsonb_array_length(file_ids)) filter (where action = 'pages.place'), 0) as taken,
             coalesce(sum(jsonb_array_length(file_ids)) filter (where action = 'pages.suggestion.dismiss'), 0) as refused
      from manual_actions
      where action in ('pages.place', 'pages.suggestion.dismiss') and after->>'from' = 'music'
        and jsonb_typeof(file_ids) = 'array'
        and created_at >= ${from} and created_at < ${to}
    `),
  )
  const cost = await readNoteSetCosts(window)
  return {
    pagesRead: num(read?.pages),
    pagesFailed: num(read?.failed),
    readSec: num(read?.ms) / 1000,
    placed: num(matches?.placed),
    placedMovedOut: num(matches?.moved_out),
    suggested: num(matches?.suggested),
    suggestionsTaken: num(answers?.taken),
    suggestionsRefused: num(answers?.refused),
    machineBoots: cost.fleet.omrBoots,
    machineLifeSec: cost.fleet.omrLifeSec,
    costUsd: cost.sets.reduce((a, s) => a + s.omrUsd, 0) + cost.deletedSets.omrUsd,
  }
}
