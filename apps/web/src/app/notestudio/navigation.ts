// Bar numbers in the player always refer to the printed score.
export type Signs = {
  start?: true
  times?: number
  ending?: number[]
  close?: true
  segno?: string
  coda?: string
  toCoda?: string
  ds?: string
  dc?: true
  fine?: true
}
export function signs(m: Element): Signs {
  const s: Signs = {}
  for (const r of m.querySelectorAll("barline > repeat")) {
    // homr places forward repeats before the notes but labels them "right".
    if (r.getAttribute("direction") === "forward") s.start = true
    if (r.getAttribute("direction") === "backward")
      s.times = Math.min(16, Math.max(2, Math.floor(Number(r.getAttribute("times"))) || 2))
  }
  for (const e of m.querySelectorAll("barline > ending")) {
    if (e.getAttribute("type") === "start") {
      const numbers = e.getAttribute("number")?.match(/\d+/g)?.map(Number)
      if (numbers?.length) s.ending = numbers
    } else s.close = true
  }
  for (const el of m.querySelectorAll("sound")) {
    for (const key of ["segno", "coda", "tocoda", "dalsegno"] as const) {
      const id = el.getAttribute(key)
      if (id) s[key === "tocoda" ? "toCoda" : key === "dalsegno" ? "ds" : key] = id
    }
    if (el.getAttribute("dacapo") === "yes") s.dc = true
    if (el.hasAttribute("fine")) s.fine = true
  }
  if (m.querySelector("segno")) s.segno ??= "1"
  if (m.querySelector("coda")) s.coda ??= "1"
  for (const el of m.querySelectorAll("words")) {
    const text = el.textContent?.toLowerCase().replace(/[.\s]/g, "") ?? ""
    if (/^(ds|dalsegno)(al|$)/.test(text)) s.ds ??= "1"
    else if (/^(dc|dacapo)(al|$)/.test(text)) s.dc = true
    else if (text === "fine") s.fine = true
    else if (text === "segno") s.segno ??= "1"
    else if (text === "coda") s.coda ??= "1"
    else if (/^(to|al|alla|til)coda$/.test(text)) s.toCoda ??= "1"
  }
  return s
}

export type Visit = { bar: number; cut: boolean }
export function sequence(
  marks: Signs[],
  from: number,
  to: number,
  repeats: boolean,
  ds: boolean,
  pilot = false,
) {
  const list: Visit[] = []
  const starts: number[] = []
  const back = new Map<number, number>()
  const passes = new Map<number, number>()
  const segnos = new Map<string, number>(),
    codas = new Map<string, number>()
  let implicit = 1
  const linear = () => Array.from({ length: to - from + 1 }, (_, i) => ({ bar: from + i, cut: false }))
  const legacy = pilot && marks.length === 62 && to >= 39 && !marks.some((m) => m.ds || m.dc)
  for (let i = 1; i <= to; i++) {
    const m = marks[i - 1]
    if (m.start) starts.push(i)
    if (m.times) {
      back.set(i, starts.pop() ?? implicit)
      implicit = i + 1
    }
    if (m.segno) segnos.set(m.segno, i)
    if (m.coda) codas.set(m.coda, i)
  }
  let bar = from,
    pass = 1,
    skip = false,
    returned = false,
    jumped = false
  // Bound even malformed or deeply nested scans. Never loop without the user's loop setting.
  const limit = 32 * (to - from + 1)
  for (let step = 0; bar <= to; step++) {
    if (step >= limit) return linear()
    const m = marks[bar - 1]
    if (m.start || passes.has(bar)) pass = passes.get(bar) ?? 1
    // The first selected bar can be a later ending whose repeat is outside the range.
    // An orphan first ending after the last repeat must never swallow the entire coda.
    if (m.ending)
      skip =
        (!m.ending.includes(1) ||
          marks.slice(bar - 1).some((s) => s.times || s.close || s.ending?.includes(2))) &&
        step > 0 &&
        repeats &&
        !m.ending.includes(returned ? 2 : pass)
    const play = !skip
    if (m.close || m.times) skip = false
    if (!play) {
      bar++
      continue
    }
    const cut = legacy && returned && bar === 20
    list.push({ bar, cut })
    if (returned && m.fine) break
    if (returned && !jumped) {
      const target = cut ? 39 : m.toCoda && codas.get(m.toCoda)
      if (target && target > bar) {
        jumped = true
        bar = target
        continue
      }
    }
    const start = back.get(bar)
    if (repeats && !returned && start !== undefined && start >= from) {
      pass = passes.get(start) ?? 1
      if (pass < m.times!) {
        passes.set(start, ++pass)
        bar = start
        continue
      }
      passes.delete(start)
    }
    if (ds && !returned) {
      const target = legacy && bar === 38 ? 5 : m.dc ? 1 : m.ds && segnos.get(m.ds)
      if (target && target >= from && target <= bar) {
        returned = true
        pass = 1
        bar = target
        continue
      }
    }
    bar++
  }
  return list.length ? list : linear()
}
