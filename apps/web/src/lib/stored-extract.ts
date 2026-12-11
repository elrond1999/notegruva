import type { ExtractStageOutput } from "@notegruva/core/pipeline"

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
