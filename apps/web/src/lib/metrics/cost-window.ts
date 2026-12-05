/**
 * The period a cost is worked out for: from a moment up to, not including,
 * another. Days and months are Norwegian ones (Europe/Oslo). Pure.
 */

export interface CostWindow {
  from: Date
  to: Date
}

const DAY_MS = 86_400_000
const TIME_ZONE = "Europe/Oslo"

const parts = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
})

/** How far Oslo's clock is ahead of UTC at this moment. */
function offsetMs(at: Date): number {
  const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, Number(x.value)]))
  const asUtc = Date.UTC(p.year ?? 0, (p.month ?? 1) - 1, p.day, p.hour, p.minute, p.second)
  return asUtc - Math.floor(at.getTime() / 1000) * 1000
}

/** Midnight in Oslo, for a year, month (1 to 12, may run over) and day. */
function osloMidnight(year: number, month: number, day: number): Date {
  const utc = Date.UTC(year, month - 1, day)
  const guess = new Date(utc - offsetMs(new Date(utc)))
  return new Date(utc - offsetMs(guess))
}

/** "2026-11-03" to [2026, 11, 3]; null when it is no real date. */
function parseDay(text: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!m) return null
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const d = new Date(Date.UTC(year, month - 1, day))
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? [year, month, day] : null
}

/** The Oslo day a moment falls on, as "2026-11-03". */
export function osloDay(at: Date): string {
  return parts.format(at).slice(0, 10)
}

/** The month a moment falls in, as "2026-11". */
export function osloMonth(at: Date): string {
  return osloDay(at).slice(0, 7)
}

/** The months from `first` up to the one `now` is in, newest first. */
export function monthsSince(first: string, now: Date): string[] {
  const [year, month] = first.split("-").map(Number)
  const last = osloMonth(now)
  const months: string[] = []
  for (let i = 0; months.length < 1200; i++) {
    const key = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1 + i, 1)).toISOString().slice(0, 7)
    if (key > last) break
    months.unshift(key)
  }
  return months
}

/** A whole month, cut off at `now` when it is not over. */
export function monthWindow(month: string, now: Date): CostWindow {
  const [year, m] = month.split("-").map(Number)
  const from = osloMidnight(year ?? 0, m ?? 1, 1)
  const end = osloMidnight(year ?? 0, (m ?? 1) + 1, 1)
  return { from, to: end < now ? end : now }
}

/** From the first day to the last one, both counted, cut off at `now`. */
export function dayRangeWindow(fromDay: string, toDay: string | null, now: Date): CostWindow | { error: string } {
  const from = parseDay(fromDay)
  if (!from) return { error: `Not a date (YYYY-MM-DD): ${fromDay}` }
  const to = toDay === null ? null : parseDay(toDay)
  if (toDay !== null && !to) return { error: `Not a date (YYYY-MM-DD): ${toDay}` }
  const start = osloMidnight(...from)
  const end = to ? osloMidnight(to[0], to[1], to[2] + 1) : now
  if (start >= now) return { error: `The period has not started yet: ${fromDay}` }
  if (end <= start) return { error: `The last day is before the first: ${fromDay} to ${toDay}` }
  return { from: start, to: end < now ? end : now }
}

/** The last `days` days. */
export function lastDaysWindow(days: number, now: Date): CostWindow {
  return { from: new Date(now.getTime() - days * DAY_MS), to: now }
}

export function daysIn(window: CostWindow): number {
  return (window.to.getTime() - window.from.getTime()) / DAY_MS
}
