/**
 * Words for ingest batches as the UI shows them (the files view and the
 * batch log under Innstillinger). Pure, so stories can use them too.
 */
/** The channel of a batch that holds pages a person moved out of a set into
 *  the staging area (lib/note-set-split.ts, `movePagesToStaging`). */
export const MOVED_CHANNEL = "moved"

export const CHANNEL_LABEL: Record<string, string> = {
  upload: "Opplasting",
  sftp: "Skriver",
  email: "E-post",
  moved: "Flyttet",
}

/** Where a batch's files came from, as a sentence fragment: "fra skriveren". */
export const CHANNEL_SOURCE: Record<string, string> = {
  upload: "lastet opp",
  sftp: "fra skriveren",
  email: "fra e-post",
  moved: "flyttet hit",
}

/**
 * Pinned to Oslo time: the server runs in UTC, so without it the server HTML
 * and the browser render different hours and React hydration fails (#418).
 */
export function formatWhen(value: Date): string {
  return new Intl.DateTimeFormat("nb-NO", {
    timeZone: "Europe/Oslo",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value)
}

export function formatBytes(size: number): string {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`
  if (size >= 1024) return `${Math.round(size / 1024)} kB`
  return `${size} B`
}
