import { drums, pitchedPercussion, timbre } from "./instruments"
import type { Visit } from "./navigation"
import { createMix, drum as strike } from "./mix"
import { sampleNote, loadSamples } from "./samples"
import { midi, type Hit, type Score } from "./score"
export type Track = {
  manualSound?: boolean
  level?: number
  pan?: number
  score: Score
  sound: string
  transpose?: number
}
export function soloVoice(score: Score, voice: string) {
  if (!voice) return score
  return { ...score, bars: score.bars.map((b) => ({ ...b, hits: b.hits.filter((h) => h.voice === voice) })) }
}
// Merge tied notes only along the sequence that will actually be heard.
export function tiedLength(
  score: Score,
  order: Visit[],
  index: number,
  h: Hit,
  previous: number,
  beats: number,
) {
  const same = (n: Hit) =>
    !n.rest &&
    !n.grace &&
    n.voice === h.voice &&
    n.step === h.step &&
    n.octave === h.octave &&
    n.alter === h.alter
  const bar = h.bar
  if (h.tied) {
    const source =
      h.beat === 0
        ? previous === bar - 1 && previous > 0
          ? score.bars[previous - 1]
          : undefined
        : score.bars[bar - 1]
    if (
      source?.hits.some(
        (n) => same(n) && n !== h && Math.abs(n.beat + n.duration - (h.beat || source.beats)) < 0.001,
      )
    )
      return 0
  }
  let total = h.duration,
    end = h.beat + total,
    j = index,
    size = beats
  while (!order[j].cut) {
    const step = order[j].bar
    if (Math.abs(end - size) < 0.001) {
      if (order[j + 1]?.bar !== step + 1) break
      j++
      end = 0
      size = score.bars[step]?.beats
    }
    const next = score.bars[order[j].bar - 1]?.hits.find(
      (n) => n.tied && same(n) && Math.abs(n.beat - end) < 0.001,
    )
    if (!next || next.duration <= 0 || next.beat + next.duration <= end) break
    total += order[j].cut ? Math.min(1, next.duration) : next.duration
    end = next.beat + next.duration
  }
  return total
}
export function frequency(h: Hit, shift: number) {
  return 440 * 2 ** ((midi(h.step, h.octave, h.alter) + shift - 69) / 12)
}
export function warmBank() {
  context ??= new AudioContext()
  return loadSamples(context)
}
let context: AudioContext | undefined
function audio() {
  context ??= new AudioContext()
  void context.resume()
  return context
}
const balance: Record<string, number> = {
  Piccolo: 0.43,
  Fløyte: 0.75,
  Obo: 0.69,
  Baryton: 0.82,
  Altsaksofon: 0.8,
  Tenorsaksofon: 0.84,
  Klokkespill: 0.62,
  Xylofon: 1.15,
  Cymbal: 0.76,
  Hengecymbal: 1.25,
  Kubjelle: 0.85,
  Tamburin: 0.95,
  Skarptromme: 1.32,
  Stortromme: 1.68,
  Fløytesignal: 0.26,
}
function sound(
  ctx: AudioContext,
  out: AudioNode,
  track: Track,
  h: Hit,
  start: number,
  seconds: number,
  written: boolean,
) {
  const gain = ctx.createGain()
  const name = timbre(track.sound, h, track.manualSound)
  const drum = drums.includes(name)
  const snare = name !== "Stortromme" && name !== "Tomtom"
  // Small, repeatable differences in ensemble attacks avoid phase-locked unisons.
  if (!drum && track.pan !== undefined)
    start += 0.001 * (Math.abs(Math.round(track.pan * 100) + h.bar * 3 + Math.round(h.beat * 4)) % 11)
  const length = Math.max(
    pitchedPercussion.includes(name) && !h.staccato ? 0.38 : 0.07,
    seconds * (h.staccato ? 0.44 : h.accent ? 0.87 : 0.97),
  )
  const weight = h.beat === 0 ? 1.04 : h.beat % 1 ? 0.94 : 1
  const peak = (balance[name] ?? 1) * (h.accent ? 0.192 : 0.155) * weight * (h.dynamic ?? 1)
  if (drum) gain.gain.value = peak
  else {
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(
      peak,
      start + (pitchedPercussion.includes(name) ? 0.002 : h.accent ? 0.009 : 0.016),
    )
    gain.gain.exponentialRampToValueAtTime(
      peak * (h.accent ? 0.7 : 0.8),
      start + length - Math.min(0.065, length * 0.32),
    )
    gain.gain.linearRampToValueAtTime(0, start + length)
  }
  const channel = ctx.createGain()
  channel.gain.value = track.level ?? 1
  const pan = ctx.createStereoPanner()
  pan.pan.value = track.pan ?? 0
  gain.connect(channel).connect(pan).connect(out)
  const shift = written ? 0 : (track.transpose ?? h.shift)
  if (drum) {
    const velocity = h.accent ? 119 : weight === 1.04 ? 103 : 79
    if (sampleNote(ctx, gain, name, velocity, start, 3)) return
    gain.gain.value = peak * (snare ? 1.9 : 1.7)
  }
  if (!drum && sampleNote(ctx, gain, name, midi(h.step, h.octave, h.alter) + shift, start, length)) return
  if (drum) {
    const node = ctx.createBufferSource()
    node.buffer = strike(ctx, snare, h.bar + Math.round(h.beat * 2))
    node.connect(gain)
    node.start(start)
    return
  }
  const osc = ctx.createOscillator()
  const partials =
    track.sound === "Klarinett"
      ? [0, 1, 0.04, 0.48, 0.03, 0.2, 0.02, 0.05]
      : track.sound === "Horn"
        ? [0, 1, 0.62, 0.26, 0.09, 0.02]
        : track.sound === "Trombone"
          ? [0, 1, 0.78, 0.51, 0.34, 0.19, 0.14, 0.08]
          : track.sound === "Bass"
            ? [0, 1, 0.94, 0.64, 0.4, 0.23, 0.14]
            : track.sound.endsWith("saksofon")
              ? [0, 1, 0.75, 0.37, 0.25, 0.18, 0.07]
              : track.sound === "Kornett"
                ? [0, 1, 0.55, 0.28, 0.21, 0.14, 0.08, 0.05]
                : track.sound === "Orgel"
                  ? [0, 1, 0.6, 0.18, 0.4, 0.05, 0.1]
                  : track.sound === "Piano"
                    ? [0, 1, 0.42, 0.25, 0.12, 0.07]
                    : [0, 1, 0.11, 0.05]
  osc.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(partials.length), new Float32Array(partials)))
  if (track.sound === "Piano") gain.gain.exponentialRampToValueAtTime(0.001, start + length - 0.024)
  osc.frequency.setValueAtTime(frequency(h, written ? 0 : (track.transpose ?? h.shift)), start)
  osc.connect(gain)
  osc.start(start)
  osc.stop(start + length)
}
export function audition(track: Track, h: Hit, written: boolean) {
  if (h.rest) return
  const ctx = audio()
  sound(ctx, ctx.destination, track, h, ctx.currentTime, 0.32, written)
}
export type Plan = {
  tracks: Track[]
  from: number
  to: number
  bpm: number
  room: number
  factors: number[]
  loop: boolean
  order: Visit[]
  written: boolean
  progress: (bar: number, beat: number) => void
  done: () => void
}
export type Transport = {
  plan?: Plan
  player?: ReturnType<typeof play>
  group?: number
  settings?: { from: number; to: number; loop: boolean; written: boolean; ds: boolean; repeats: boolean }
  resume?: number
  tempos: Map<number | undefined, number>
}

// Keep a single audio clock across React workspace changes. Only schedule a
// short window so a new part or tempo takes effect while the beat advances.
export function play(state: Transport, first: number) {
  const ctx = audio()
  let bus = createMix(ctx)
  let bar = first,
    beat = 0,
    order = state.plan!.order,
    index =
      order[state.resume ?? -1]?.bar === first ? state.resume! : order.findIndex((v) => v.bar === first),
    time = ctx.currentTime + 0.035,
    frame = 0,
    ending = false
  let previous = 0
  const pending: { start: number; index: number; bar: number; beat: number; unit: number }[] = []
  function queue() {
    const p = state.plan!
    const now = ctx.currentTime
    const horizon = now + 0.22
    if (ending) return
    const volume = 1.24 / Math.sqrt(Math.max(1, p.tracks.length))
    if (bus.input.gain.value !== volume) bus.input.gain.setTargetAtTime(volume, now, 0.015)
    if (bus.wet.gain.value !== p.room) bus.wet.gain.setTargetAtTime(p.room, now, 0.03)
    if (order !== p.order) {
      order = p.order
      if (order[index]?.bar !== bar) index = order.findIndex((v) => v.bar === bar)
    }
    if (index < 0) {
      index = 0
      bar = order[0].bar
      beat = previous = 0
    }
    while (time < horizon) {
      const unit = 60 / (p.bpm * (p.factors[bar - 1] || 1))
      const cut = order[index].cut
      const durations = p.tracks
        .map((t) => t.score.bars[bar - 1]?.beats)
        .filter(Boolean)
        .sort((a, b) => a - b)
      const beats = cut ? 1 : durations[Math.floor((durations.length - 1) / 2)] || 4
      const end = Math.min(beats, beat + (horizon - time) / unit)
      pending.push({ start: time, index, bar, beat, unit })
      for (const track of p.tracks) {
        const bars = track.score.bars
        for (const h of bars[bar - 1]?.hits ?? []) {
          if (h.beat < beat - 1e-7 || h.beat >= end - 1e-7 || h.rest || h.grace) continue
          const duration = tiedLength(track.score, order, index, h, previous, beats)
          if (!duration) continue
          const start = time + (h.beat - beat) * unit
          if (start + duration * unit > now)
            sound(
              ctx,
              bus.input,
              track,
              h,
              Math.max(now, start),
              (cut ? Math.min(1 - h.beat, duration) : duration) * unit,
              p.written,
            )
        }
      }
      time += Math.max(0, end - beat) * unit
      beat = end
      if (beat < beats - 1e-7) break
      beat = 0
      previous = bar
      if (++index >= order.length) {
        if (!p.loop) {
          ending = true
          break
        }
        previous = index = 0
      }
      bar = order[index].bar
    }
  }
  function draw() {
    const now = ctx.currentTime
    if (ending && now >= time) {
      state.resume = undefined
      state.plan!.done()
      return
    }
    while (pending.length > 1 && pending[1].start <= now) pending.shift()
    const point = pending[0]
    if (point) state.resume = point.index
    if (point) state.plan!.progress(point.bar, point.beat + Math.max(0, now - point.start) / point.unit)
    frame = requestAnimationFrame(draw)
  }
  const interval = window.setInterval(queue, 45)
  function release() {
    const master = bus.master
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.007)
    window.setTimeout(() => master.disconnect(), 65)
  }
  function stop() {
    clearInterval(interval)
    cancelAnimationFrame(frame)
    release()
  }
  function seek(target: number) {
    release()
    bus = createMix(ctx)
    pending.length = 0
    bar = target
    beat = 0
    previous = 0
    order = state.plan!.order
    index = order.findIndex((v) => v.bar === target)
    ending = false
    time = ctx.currentTime + 0.02
    queue()
  }
  queue()
  frame = requestAnimationFrame(draw)
  return { stop, seek }
}
