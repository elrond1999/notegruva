export type Voice = { id: string; name: string; pages: string[]; score: boolean; shift: number }
export type Revision = {
  target?: number | null
  bars: number | null
  reason: string | null
  id: string
  voice: string
  name: string
  source: string
  pages: string[]
  status: string
  progress: number
  cost: number | null
  approved: boolean
  date: string
}
export type Library = {
  id: string
  title: string
  admin: boolean
  ai: string
  homr: string
  voices: Voice[]
  versions: Revision[]
}
export function estimate(pages: number, homr: boolean, scorePages = 0) {
  if (homr) return "0 kr i API-kostnad"
  const format = (n: number) =>
    n.toLocaleString("nb-NO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return "ca. " + format(pages * 0.25) + "–" + format(pages * 0.6 + scorePages * 1.9) + " kr"
}
export function shiftFor(name: string, key: string, clef?: string) {
  const k = key.replace("♭", "b")
  if (/piccolo/i.test(name)) return k === "Db" ? 13 : 12
  if (clef === "bass") return 0
  // Written C4 sounds as Bb1 or Eb2 on brass band treble-clef tubas.
  if (clef === "treble" && /^tuba$/i.test(name)) {
    if (k === "Bb") return -26
    if (k === "Eb") return -21
  }
  if (k === "Bb")
    return /tenor[ -]?(sax|saksofon)|bass[ -]?(clarinet|klarinett)|euphonium|baritone|baryton|trombone/i.test(
      name,
    )
      ? -14
      : -2
  if (k === "Eb")
    return /clarinet|cornet|klarinett|kornett/i.test(name)
      ? 3
      : /bar(yt(on)?|itone)[ -]?(sax|saksofon)/i.test(name)
        ? -21
        : -9
  return k === "F" ? -7 : 0
}

// A subset may only omit pages. Never allow foreign, reordered or repeated IDs.
export function pageSubset(all: string[], pages: unknown): pages is string[] {
  if (!Array.isArray(pages) || !pages.length || pages.length > all.length) return false
  let i = 0
  for (const p of all) if (p === pages[i]) i++
  return i === pages.length && new Set(pages).size === pages.length
}
