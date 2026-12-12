/**
 * Separate a film credit for display only. Keep the full catalog title for
 * editing, search, export and sync. Avoid e.g. "Theme From Star Wars".
 */
export function displayTitle(title: string) {
  const match = /^(.+?)\s+((?:from|fra)\s+.+?)(\s+v\d+)?$/iu.exec(title)
  if (!match || !/\s/.test(match[1]) || !/\S+\s+\S+\s+\S+/.test(match[2])) {
    return { main: title, subtitle: null }
  }
  return { main: match[1] + (match[3] ?? ""), subtitle: match[2] }
}
