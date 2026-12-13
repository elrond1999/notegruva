export function tempoGuess(text: string) {
  const numeric = Number(
    text
      .match(/(?:♩|q|bpm)\s*[:=]?\s*(\d{2,3})\b|\b(\d{2,3})\s*bpm\b/i)
      ?.slice(1)
      .find(Boolean),
  )
  if (numeric >= 20 && numeric <= 400) return numeric
  const markings: [RegExp, number][] = [
    [/\b(presto|prestissimo)\b/i, 180],
    [/\bvivace\b/i, 156],
    [/\ballegretto\b/i, 112],
    [/\ballegro\b/i, 136],
    [/\b(marsj|march|marcia)\b/i, 120],
    [/\bmoderato\b/i, 104],
    [/\bandante\b/i, 84],
    [/\badagio\b/i, 68],
    [/\blargo\b/i, 54],
    [/\bmedium tempo\b/i, 112],
  ]
  return markings.find(([pattern]) => pattern.test(text))?.[1]
}

export function tempoPlan(xmls: string[], demo: boolean) {
  const measures = xmls.map((xml) =>
    Array.from(new DOMParser().parseFromString(xml, "application/xml").querySelectorAll("part > measure")),
  )
  const marks = measures[0].map((_, i) => {
    const row = measures.map((ms) => ms[i]).filter(Boolean)
    const words = row
      .flatMap((m) => Array.from(m.querySelectorAll("direction-type > words"), (w) => w.textContent || ""))
      .join(" ")
    let bpm = 0
    for (const m of row) {
      const met = m.querySelector("metronome")
      const beat = met?.querySelector("beat-unit")?.textContent || "quarter"
      const units: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, "16th": 0.25 }
      const number =
        Number(m.querySelector("sound[tempo]")?.getAttribute("tempo")) ||
        Number(met?.querySelector("per-minute")?.textContent) *
          (units[beat] ?? 1) *
          (met?.querySelector("beat-unit-dot") ? 1.5 : 1)
      if (number >= 20 && number <= 400) {
        bpm = number
        break
      }
    }
    return { words, bpm }
  })
  return resolveTempo(marks, demo)
}

export function resolveTempo(marks: { words: string; bpm: number }[], demo: boolean) {
  const first = marks[0]
  const initial = Math.round(first?.bpm || (demo ? 124 : (tempoGuess(first?.words || "") ?? 108)))
  let factor = 1
  const factors = marks.map(({ words, bpm }, i) => {
    if (i === 0) return 1
    if (bpm) factor = bpm / initial
    else if (/\b(tempo (i|1|primo)|a tempo)\b/i.test(words)) factor = 1
    else if (/\bslower\b/i.test(words)) factor = 0.8
    return factor
  })
  marks.forEach(({ words }, i) => {
    if (!/\baccel/i.test(words)) return
    const end = marks.findIndex(
      (m, j) => j > i && (m.bpm || /\b(tempo (i|1|primo)|a tempo)\b/i.test(m.words)),
    )
    if (end > i)
      for (let j = i + 1; j < end; j++)
        factors[j] = factors[i] + ((factors[end] - factors[i]) * (j - i)) / (end - i)
  })
  return { initial, factors }
}
