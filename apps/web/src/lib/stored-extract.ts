import { sql } from "drizzle-orm"
import type { ExtractStageOutput } from "@notegruva/core/pipeline"
import { stageRuns } from "@/db/schema"

/**
 * What a page's extract result looks like in `stage_runs.result`: all of it,
 * except the music regions, which only the stage itself uses. Every place
 * that saves a reading goes through here. Each used to list the fields by
 * hand, and the margin text and the staff width were read on every page and
 * never saved, with nothing failing, since readers treat a field as optional.
 */
export function storedExtract(result: ExtractStageOutput): Omit<ExtractStageOutput, "musicRegions"> {
  const { musicRegions: _regions, ...stored } = result
  return stored
}

/**
 * The stored extract result as a browser may get it: without the margin text,
 * which no view shows and where a store's order line names its buyer, and
 * without the turned text, which no view shows either and is mostly music read
 * as letters. Every query whose result reaches the client selects this, never
 * `stageRuns.result`.
 */
export const extractForBrowser = sql<unknown>`${stageRuns.result} - 'marginLines' - 'turnedLines'`
