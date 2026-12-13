// Audience perspective. Keep the low end close to center on small speakers.
export function seat(name: string, sound: string) {
  const chairs: Record<string, [number, number]> = {
    "1. kornett i B": [1, -0.35],
    "2. kornett i B": [0.85, -0.6],
    "3. kornett i B": [0.8, -0.8],
    "Kornett i Ess": [0.75, -0.15],
    "Piccolo i Dess": [0.8, 0.25],
    "Klarinett i Ess": [0.7, 0.55],
    "2. klarinett i B": [0.85, 0.75],
    "3. klarinett i B": [0.9, 0.35],
    "2. horn i Ess": [1.05, 0.05],
    "4. horn i Ess": [1.05, 0.2],
    "3. tenor i B (trombone)": [1.1, -0.45],
    "Barytonsaksofon i Ess": [1.2, 0.45],
    "Bass i Ess": [1.35, -0.05],
    Slagverk: [1.1, 0.1],
  }
  const [level, pan] = chairs[name] ?? [
    1,
    (
      { Kornett: -0.4, Fløyte: 0.25, Klarinett: 0.45, Trombone: -0.35, Horn: 0.15, Saksofon: 0.3 } as Record<
        string,
        number
      >
    )[sound] ?? 0,
  ]
  return { level, pan }
}
function noise(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
}
const rooms = new WeakMap<BaseAudioContext, AudioBuffer>()
function room(ctx: AudioContext) {
  let ir = rooms.get(ctx)
  if (ir) return ir
  const rate = ctx.sampleRate
  ir = ctx.createBuffer(2, Math.floor(rate * 1.15), rate)
  const rand = noise(7234)
  for (let ch = 0; ch < 2; ch++) {
    const a = ir.getChannelData(ch)
    let low = 0
    for (let i = Math.floor(0.029 * rate); i < a.length; i++) {
      low += 0.36 * (rand() - low)
      a[i] = low * Math.exp(-6 * (i / rate - 0.029))
    }
    for (const t of [0.013, 0.021, 0.031, 0.043]) a[Math.floor(rate * (t + 0.003 * rand()))] = rand() * 7
  }
  rooms.set(ctx, ir)
  return ir
}
export function createMix(ctx: AudioContext) {
  const input = ctx.createGain(),
    master = ctx.createGain(),
    sum = ctx.createGain(),
    verb = ctx.createConvolver(),
    wet = ctx.createGain()
  const low = ctx.createBiquadFilter()
  low.type = "lowshelf"
  low.frequency.value = 220
  low.gain.value = 2.5
  const high = ctx.createBiquadFilter()
  high.type = "highshelf"
  high.frequency.value = 2800
  high.gain.value = -1.6
  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = -8
  limiter.knee.value = 6
  limiter.ratio.value = 14
  limiter.attack.value = 0.003
  limiter.release.value = 0.18
  verb.buffer = room(ctx)
  wet.gain.value = 0.52
  input.connect(verb).connect(wet).connect(sum)
  input.connect(sum)
  sum.connect(low).connect(high).connect(limiter).connect(master)
  master.connect(ctx.destination)
  return { input, master, wet }
}

// Synthesize and cache short, slightly different drum strikes. A decaying
// pitch bend models the head, while filtered noise models wire and beater.
const kits = new WeakMap<BaseAudioContext, Map<number, AudioBuffer>>()
export function drum(ctx: AudioContext, snare: boolean, stroke: number) {
  let kit = kits.get(ctx)
  if (!kit) {
    kit = new Map()
    kits.set(ctx, kit)
  }
  const key = (snare ? 4 : 0) + (stroke % 4)
  const cached = kit.get(key)
  if (cached) return cached
  const rate = ctx.sampleRate,
    buf = ctx.createBuffer(1, Math.ceil(rate * (snare ? 0.35 : 0.58)), rate)
  const a = buf.getChannelData(0),
    rand = noise(7847 + key)
  let low = 0,
    high = 0
  for (let i = 0; i < a.length; i++) {
    const t = i / rate,
      phase =
        2 *
        Math.PI *
        ((snare ? 195 : 68) * (1 + 0.006 * (key % 4)) * t + (snare ? 1.2 : 1.65) * (1 - Math.exp(-t / 0.018)))
    low += 0.55 * (rand() - low)
    high += 0.18 * (low - high)
    const skin = Math.sin(phase) + 0.29 * Math.sin(phase * 1.59) + 0.13 * Math.sin(phase * 2.14)
    const tone = snare
      ? 0.44 * skin * Math.exp(-t * 27) + 1.45 * (low - high) * Math.exp(-t * 17)
      : 0.74 * skin * Math.exp(-t * 10) + 0.42 * low * Math.exp(-t * 90)
    a[i] = Math.tanh(tone) * Math.min(1, t / 0.0015) * Math.min(1, (a.length - i) / (0.01 * rate))
  }
  kit.set(key, buf)
  return buf
}
