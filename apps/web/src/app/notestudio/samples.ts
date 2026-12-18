import { drums, pitchedPercussion } from "./instruments"
// FluidR3 GM, Frank Wen, CC BY 3.0. See public/fluid-winds.txt.
// Join the sustain to an earlier, phase-aligned cycle instead of jumping
// between arbitrary positions in the sample on long notes.
export function smoothLoop(channels: Float32Array[], rate: number, key: number) {
  const begin = Math.round(0.54 * rate),
    fade = Math.round(0.045 * rate)
  const period = rate / (440 * 2 ** ((key - 69) / 12))
  const end = begin + Math.round(Math.round((0.81 * rate) / period) * period)
  const a = channels[0]
  let best = end,
    loss = Infinity
  for (let j = end - Math.ceil(period / 2); j <= end + Math.ceil(period / 2); j++) {
    let error = 0
    for (let k = 1; k <= fade; k += 8) error += (a[j - k] - a[begin - k]) ** 2
    if (error < loss) {
      loss = error
      best = j
    }
  }
  for (const c of channels) {
    for (let k = 1; k <= fade; k++) {
      const blend = 0.5 + 0.5 * Math.cos((Math.PI * (k - 1)) / (fade - 1))
      c[best - k] += blend * (c[begin - k] - c[best - k])
    }
  }
  return { loopStart: begin / rate, loopEnd: best / rate }
}
type Sample = { loop?: ReturnType<typeof smoothLoop>; key: number; buffer: AudioBuffer; offset: number }
const bank = new Map<string, Sample[]>()
let pending: Promise<boolean> | undefined
async function loadFile(ctx: BaseAudioContext, url: string) {
  const response = await fetch(url)
  if (!response.ok) throw Error("Lydfil mangler")
  const data: Record<string, Record<string, string>> = await response.json()
  for (const [name, recordings] of Object.entries(data)) {
    const sounds = await Promise.all(
      Object.entries(recordings).map(async ([key, b64]) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
        const buffer = await ctx.decodeAudioData(bytes.buffer)
        let peak = 0,
          first = buffer.length
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          const channel = buffer.getChannelData(c)
          for (let j = 0; j < channel.length; j++) {
            const amp = Math.abs(channel[j])
            if (amp > 0.002 && j < first) first = j
            if (amp > peak) peak = amp
          }
        }
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          const channel = buffer.getChannelData(c)
          for (let j = 0; j < channel.length; j++) channel[j] *= 0.86 / Math.max(0.01, peak)
        }
        const loop =
          !drums.includes(name) &&
          !pitchedPercussion.includes(name) &&
          name !== "Piano" &&
          buffer.duration > 1.6
            ? smoothLoop(
                Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)),
                buffer.sampleRate,
                +key,
              )
            : undefined
        return { key: +key, buffer, loop, offset: Math.max(0, first / buffer.sampleRate - 0.008) }
      }),
    )
    bank.set(url.includes("winds") && name === "Fløyte" ? "Piccolo" : name, sounds)
  }
  return true
}
export function loadSamples(ctx: BaseAudioContext) {
  pending ??= Promise.all([loadFile(ctx, "/fluid-winds.json"), loadFile(ctx, "/fluid-band-v1.json")])
    .then(() => true)
    .catch(() => false)
  return pending
}
export function sampleNote(
  ctx: AudioContext,
  gain: AudioNode,
  name: string,
  pitch: number,
  start: number,
  length: number,
) {
  const notes = bank.get(name === "Barytonsaksofon" ? "Saksofon" : name)
  if (!notes?.length) return false
  const sample = notes.reduce((best, s) => (Math.abs(s.key - pitch) < Math.abs(best.key - pitch) ? s : best))
  const node = ctx.createBufferSource()
  node.buffer = sample.buffer
  const rate = drums.includes(name) ? 1 : 2 ** ((pitch - sample.key) / 12)
  node.playbackRate.value = rate
  if (sample.loop && sample.offset + length * rate > sample.loop.loopEnd) {
    node.loop = true
    node.loopStart = sample.loop.loopStart
    node.loopEnd = sample.loop.loopEnd
  }
  node.connect(gain)
  node.start(start, sample.offset)
  node.stop(start + length)
  return true
}
