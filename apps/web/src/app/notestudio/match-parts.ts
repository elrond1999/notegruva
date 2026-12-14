import type { Revision } from "@/lib/studio/types"

type Version = Pick<Revision, "id" | "bars" | "approved" | "source" | "name">

// Count each voice once per length. On ties keep the most current selections,
// then use the first length in score order.
export function matchParts<T extends Version>(parts: { current: T; versions: T[] }[]) {
  const counts = new Map<number, { voices: number; preferred: number }>()
  for (const { current, versions } of parts) {
    for (const bars of new Set([current.bars, ...versions.map((r) => r.bars)])) {
      if (!bars || bars < 1) continue
      const count = counts.get(bars) ?? { voices: 0, preferred: 0 }
      count.voices++
      if (current.bars === bars) count.preferred++
      counts.set(bars, count)
    }
  }
  const bars = [...counts].sort(([, a], [, b]) => b.voices - a.voices || b.preferred - a.preferred)[0]?.[0]
  const ensemble: T[] = []
  const skipped: string[] = []
  const switched: T[] = []
  for (const { current, versions } of parts) {
    const matches = versions.filter((r) => r.bars === bars)
    const version =
      current.bars === bars
        ? current
        : matches.find((r) => r.approved) ?? matches.find((r) => r.source !== "suggestion") ?? matches[0]
    if (!version) skipped.push(current.name)
    else {
      ensemble.push(version)
      if (version.id !== current.id) switched.push(version)
    }
  }
  return { bars, ensemble, skipped, switched }
}
