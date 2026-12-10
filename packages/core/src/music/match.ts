/**
 * Do two pages show the same bars of one piece?
 *
 * `barScore` lays the bars of one page beside the bars of the other and
 * finds the best run of bars, skipping bars at a cost (a local alignment).
 * For each pair of bars it adds up four clues, as a log-likelihood ratio in
 * nats: the same rhythm (a rare rhythm counts more), shared dynamic marks,
 * attack positions, and consonance beat by beat. Two parts of one piece are
 * different lines, so no clue asks for the same notes: it asks whether the
 * two lines move together.
 *
 * It is a port of `llr_sw` in the study's Python
 * (`apps/web/scripts/spike-omr-grouping/fingerprints.py`, 2026-12-10), kept
 * step for step so that the levels picked there (`pass.ts`) hold here. Above
 * about 15 the score is strong evidence, below 5 it is none.
 *
 * Pure: bar facts in, numbers out. Nothing here may log what it reads.
 */
import { ONSET_POSITIONS, type PageBarFacts } from "./bar-facts.js"

/** How well two pitch classes sound together, by the interval between them. */
const CONSONANCE = [1.0, -0.6, -0.2, 0.5, 0.5, 0.6, -0.4, 0.6, 0.5, 0.5, -0.2, -0.6]

// What truly aligned bars of two different lines look like. Measured on
// public-domain string quartet parts (0.39, 0.81, 0.61, 0.53) and set lower,
// because OMR errors blur every clue.
/** Chance that the other line has exactly the same rhythm in the same bar. */
const Q_RHYTHM = 0.3
/** Chance that a dynamic mark of one line is also in the other line's bar. */
const Q_DYNAMIC = 0.6
/** How many standard deviations more alike the attack positions are. */
const D_ONSET = 0.5
/** The same for consonance. */
const D_HARMONY = 0.45
/** Cost of skipping a bar in the alignment. */
const GAP = 3.0
/** The same inside a multi-bar rest. */
const GAP_REST = 0.3

const WORDS = Math.ceil(ONSET_POSITIONS / 32)

/** A page's bar facts, laid out for scoring. */
export interface MusicFeatures {
  bars: number
  rhythm: string[]
  rest: boolean[]
  /** Attack positions as a bit set, `WORDS` 32-bit words a bar. */
  onsets: Uint32Array
  beats: number[][]
  dynamics: string[][]
  inMultiRest: boolean[]
  /** Bars that are not rest (at least 1, to divide by). */
  playing: number
  /** Share of the playing bars with each rhythm, and with each dynamic mark. */
  rhythmShare: Map<string, number>
  dynamicShare: Map<string, number>
}

/** How common each rhythm and each dynamic mark is over a pile of pages. */
export interface MusicPile {
  rhythmShare: Map<string, number>
  dynamicShare: Map<string, number>
}

function shares(counts: Map<string, number>, total: number): Map<string, number> {
  return new Map([...counts].map(([k, n]) => [k, n / total]))
}

function count(into: Map<string, number>, key: string): void {
  into.set(key, (into.get(key) ?? 0) + 1)
}

export function musicFeatures(page: PageBarFacts): MusicFeatures {
  // A mark counts once a bar, however often it is written there.
  const bars = page.bars.map((bar) => ({ ...bar, dynamics: [...new Set(bar.dynamics)] }))
  const onsets = new Uint32Array(bars.length * WORDS)
  const rhythmCount = new Map<string, number>()
  const dynamicCount = new Map<string, number>()
  bars.forEach((bar, i) => {
    for (const position of bar.onsets) onsets[i * WORDS + (position >>> 5)] |= 1 << (position & 31)
    if (bar.rest) return
    count(rhythmCount, bar.rhythm)
    for (const mark of bar.dynamics) count(dynamicCount, mark)
  })
  const playing = bars.filter((b) => !b.rest).length || 1
  return {
    bars: bars.length,
    rhythm: bars.map((b) => b.rhythm),
    rest: bars.map((b) => b.rest),
    onsets,
    beats: bars.map((b) => b.beats),
    dynamics: bars.map((b) => b.dynamics),
    inMultiRest: bars.map((b) => b.inMultiRest),
    playing,
    rhythmShare: shares(rhythmCount, playing),
    dynamicShare: shares(dynamicCount, playing),
  }
}

/**
 * What is common over the pages being compared: a rhythm every page is full
 * of says little, a rare one says much. Build it from every page read for
 * the batch, the pages being placed and the reference pages alike.
 */
export function musicPile(pages: MusicFeatures[]): MusicPile {
  const rhythmCount = new Map<string, number>()
  const dynamicCount = new Map<string, number>()
  let playing = 0
  for (const page of pages) {
    playing += page.playing
    for (let i = 0; i < page.bars; i++) {
      if (page.rest[i]) continue
      count(rhythmCount, page.rhythm[i])
      for (const mark of page.dynamics[i]) count(dynamicCount, mark)
    }
  }
  return { rhythmShare: shares(rhythmCount, playing || 1), dynamicShare: shares(dynamicCount, playing || 1) }
}

function bits(v: number): number {
  let x = v - ((v >>> 1) & 0x55555555)
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

/** Index of the playing bars by a key each of them has (its rhythm, or each of its dynamic marks). */
function barsBy(page: MusicFeatures, keys: (i: number) => string[]): Map<string, number[]> {
  const index = new Map<string, number[]>()
  for (let j = 0; j < page.bars; j++) {
    if (page.rest[j]) continue
    for (const key of keys(j)) {
      const at = index.get(key)
      if (at) at.push(j)
      else index.set(key, [j])
    }
  }
  return index
}

/**
 * The score of two pages: the best run of bars that go together, in nats.
 * 0 when nothing lines up. Symmetric in `a` and `b`.
 */
export function barScore(a: MusicFeatures, b: MusicFeatures, pile: MusicPile): number {
  const na = a.bars
  const nb = b.bars
  if (na === 0 || nb === 0) return 0
  // v[i * nb + j]: evidence that bar i of a and bar j of b are the same bar.
  const v = new Float64Array(na * nb)

  // Rhythm: identical bars. With chance Q the two lines move together, else
  // the other bar is any bar of its page.
  const missRhythm = Math.log(1 - Q_RHYTHM)
  const byRhythm = barsBy(b, (j) => [b.rhythm[j]])
  for (let i = 0; i < na; i++) {
    if (a.rest[i]) continue
    const token = a.rhythm[i]
    const same = byRhythm.get(token)
    if (!same) continue
    const share = Math.max(a.rhythmShare.get(token) ?? 0, b.rhythmShare.get(token) ?? 0, pile.rhythmShare.get(token) ?? 0)
    const gain = Math.log(Q_RHYTHM / share + 1 - Q_RHYTHM) - missRhythm
    for (const j of same) v[i * nb + j] += gain
  }

  // Dynamics: the same marks in the same bars.
  const missDynamic = Math.log(1 - Q_DYNAMIC)
  const byDynamic = barsBy(b, (j) => b.dynamics[j])
  for (let i = 0; i < na; i++) {
    if (a.rest[i]) continue
    for (const mark of a.dynamics[i]) {
      const same = byDynamic.get(mark)
      if (!same) continue
      const share = Math.max(a.dynamicShare.get(mark) ?? 0, b.dynamicShare.get(mark) ?? 0, pile.dynamicShare.get(mark) ?? 0)
      const gain = Math.log(Q_DYNAMIC / share + 1 - Q_DYNAMIC) - missDynamic
      for (const j of same) v[i * nb + j] += gain
    }
  }

  // Attack positions (Jaccard) and consonance, for every pair of bars where
  // both have a note. NaN marks a pair with nothing to compare.
  const onset = new Float64Array(na * nb).fill(Number.NaN)
  const harmony = new Float64Array(na * nb).fill(Number.NaN)
  let onsetSum = 0
  let onsetSquares = 0
  let onsetCells = 0
  let harmonySum = 0
  let harmonySquares = 0
  let harmonyCells = 0
  for (let i = 0; i < na; i++) {
    const beatsA = a.beats[i]
    for (let j = 0; j < nb; j++) {
      let both = 0
      let either = 0
      let inA = 0
      let inB = 0
      for (let w = 0; w < WORDS; w++) {
        const x = a.onsets[i * WORDS + w]
        const y = b.onsets[j * WORDS + w]
        inA |= x
        inB |= y
        both += bits(x & y)
        either += bits(x | y)
      }
      if (inA === 0 || inB === 0) continue
      const alike = both / either
      onset[i * nb + j] = alike
      onsetSum += alike
      onsetSquares += alike * alike
      onsetCells++
      const beatsB = b.beats[j]
      let sum = 0
      let shared = 0
      for (let k = 0; k < Math.min(beatsA.length, beatsB.length); k++) {
        const p = beatsA[k]
        const q = beatsB[k]
        if (p < 0 || q < 0) continue
        sum += CONSONANCE[(((p - q) % 12) + 12) % 12]
        shared++
      }
      if (shared === 0) continue
      const consonant = sum / shared
      harmony[i * nb + j] = consonant
      harmonySum += consonant
      harmonySquares += consonant * consonant
      harmonyCells++
    }
  }
  const onsetMean = onsetCells ? onsetSum / onsetCells : 0
  const onsetSd = onsetCells ? Math.sqrt(Math.max(onsetSquares / onsetCells - onsetMean ** 2, 0)) : 0
  const harmonyMean = harmonyCells ? harmonySum / harmonyCells : 0
  const harmonySd = harmonyCells ? Math.sqrt(Math.max(harmonySquares / harmonyCells - harmonyMean ** 2, 0)) : 0

  // Finish v: the price of a different rhythm and of dynamic marks not
  // shared, and how far above the page's usual the two softer clues are. A
  // bar of rest says nothing.
  const halfOnset = (D_ONSET * D_ONSET) / 2
  const halfHarmony = (D_HARMONY * D_HARMONY) / 2
  for (let i = 0; i < na; i++) {
    for (let j = 0; j < nb; j++) {
      const at = i * nb + j
      if (a.rest[i] || b.rest[j]) {
        v[at] = 0
        continue
      }
      let cell = v[at] + missRhythm
      const marks = a.dynamics[i].length + b.dynamics[j].length
      if (marks > 0) cell += 0.5 * marks * missDynamic
      if (!Number.isNaN(onset[at]) && onsetSd > 0) cell += (D_ONSET * (onset[at] - onsetMean)) / onsetSd - halfOnset
      if (!Number.isNaN(harmony[at]) && harmonySd > 0) cell += (D_HARMONY * (harmony[at] - harmonyMean)) / harmonySd - halfHarmony
      v[at] = cell
    }
  }

  // The best run of bars, with skips allowed (local alignment).
  let previous = new Float64Array(nb + 1)
  let best = 0
  for (let i = 0; i < na; i++) {
    const current = new Float64Array(nb + 1)
    const skipA = a.inMultiRest[i] ? GAP_REST : GAP
    for (let j = 0; j < nb; j++) {
      let h = previous[j] + v[i * nb + j]
      const up = previous[j + 1] - skipA
      const left = current[j] - (b.inMultiRest[j] ? GAP_REST : GAP)
      if (up > h) h = up
      if (left > h) h = left
      if (h > 0) {
        current[j + 1] = h
        if (h > best) best = h
      }
    }
    previous = current
  }
  return best
}

/**
 * The score of a page against a set: the mean of its two best reference
 * pages (the one, when only one could be read). One good page can be luck,
 * for instance a rhythm two pieces share. Null with no reference page.
 */
export function musicMatch(page: MusicFeatures, references: MusicFeatures[], pile: MusicPile): number | null {
  const scores = references.map((reference) => barScore(page, reference, pile)).sort((x, y) => y - x)
  if (scores.length === 0) return null
  const top = scores.slice(0, 2)
  return top.reduce((sum, s) => sum + s, 0) / top.length
}
