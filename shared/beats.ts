// Finds the beat of a song: how the loudness of every pitch grows, the most regular step, and the best chain of beats with that step.
import type { Beats } from './types.ts'

const SIZE = 1024
const HOP = 256

/** In-place FFT of the usual kind; the length is a power of two. */
export function fft(re: Float32Array | Float64Array, im: Float32Array | Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const { cos, sin } = turns(len)
    for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
      const a = i + k
      const b = a + half
      const x = re[b] * cos[k] - im[b] * sin[k]
      const y = re[b] * sin[k] + im[b] * cos[k]
      re[b] = re[a] - x
      im[b] = im[a] - y
      re[a] += x
      im[a] += y
    }
  }
}
const tables = new Map<number, { cos: Float64Array; sin: Float64Array }>()
function turns(len: number) {
  let t = tables.get(len)
  if (!t) {
    t = { cos: new Float64Array(len / 2), sin: new Float64Array(len / 2) }
    for (let k = 0; k < len / 2; k++) {
      t.cos[k] = Math.cos((-2 * Math.PI * k) / len)
      t.sin[k] = Math.sin((-2 * Math.PI * k) / len)
    }
    tables.set(len, t)
  }
  return t
}

/** Growth of loudness over the pitches, one number per step. Peaks stand where notes and drums begin. */
function onsets(sound: Float32Array) {
  const window = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE))
  // Bands get wider with the pitch, as in hearing.
  const bands = 32
  const edge = Array.from({ length: bands + 1 }, (_, b) => Math.round(2 * (SIZE / 4) ** (b / bands)) + b)
  const steps = Math.max(0, Math.floor((sound.length - SIZE) / HOP) + 1)
  const out = new Float64Array(steps)
  let old = new Float64Array(bands)
  const re = new Float64Array(SIZE)
  const im = new Float64Array(SIZE)
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < SIZE; i++) re[i] = sound[s * HOP + i] * window[i]
    im.fill(0)
    fft(re, im)
    const now = new Float64Array(bands)
    for (let b = 0; b < bands; b++) {
      let sum = 0
      for (let k = edge[b]; k < edge[b + 1] && k < SIZE / 2; k++) sum += re[k] * re[k] + im[k] * im[k]
      now[b] = Math.log1p(100 * Math.sqrt(sum))
      if (s) out[s] += Math.max(0, now[b] - old[b])
    }
    old = now
  }
  // Only what stands out from its surroundings counts.
  const reach = 40
  let sum = 0
  const flat = new Float64Array(steps)
  for (let i = -reach; i < steps; i++) {
    sum += (out[i + reach] ?? 0) - (out[i - reach - 1] ?? 0)
    if (i >= 0) flat[i] = Math.max(0, out[i] - sum / (2 * reach + 1))
  }
  const spread = Math.sqrt(flat.reduce((n, v) => n + v * v, 0) / Math.max(1, steps)) || 1
  return flat.map(v => v / spread)
}

export function findBeats(sound: Float32Array, rate: number): Beats {
  const flux = onsets(sound)
  const perSecond = rate / HOP
  if (flux.length < perSecond * 3) return { bpm: 0, beats: [] }
  // The step with the best match between the song and the song moved by that step. People tap near 120 a minute, so such steps weigh more.
  let best = 0
  let period = perSecond / 2
  const match = (lag: number) => {
    let sum = 0
    for (let i = lag; i < flux.length; i++) sum += flux[i] * flux[i - lag]
    return sum / (flux.length - lag)
  }
  const from = Math.floor(perSecond * 60 / 200)
  const to = Math.ceil(perSecond * 60 / 60)
  const near = Array.from({ length: to * 2 + 2 }, (_, lag) => (lag >= from - 1 ? match(lag) : 0))
  for (let lag = from; lag <= to; lag++) {
    const score = (near[lag] + 0.5 * near[lag * 2]) * Math.exp(-0.5 * (Math.log2((lag / perSecond) / 0.5) / 0.7) ** 2)
    if (score > best) {
      best = score
      // A parabola through the neighbours gives the step finer than one sample.
      const [a, b, c] = [near[lag - 1], near[lag], near[lag + 1]]
      const bend = a - 2 * b + c
      period = lag + (bend < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / bend)) : 0)
    }
  }
  // The best chain: every beat stands on a peak and about one step after the previous one.
  const score = new Float64Array(flux.length)
  const back = new Int32Array(flux.length).fill(-1)
  for (let i = 0; i < flux.length; i++) {
    let top = 0
    for (let j = Math.max(0, Math.round(i - period * 2)); j <= i - period / 2; j++) {
      const s = score[j] - 100 * Math.log((i - j) / period) ** 2
      if (s > top) {
        top = s
        back[i] = j
      }
    }
    score[i] = flux[i] + top
  }
  let last = flux.length - 1
  for (let i = Math.max(0, Math.floor(flux.length - period)); i < flux.length; i++) if (score[i] > score[last]) last = i
  const chain: number[] = []
  for (let i = last; i >= 0; i = back[i]) chain.unshift(i)
  // Silence at the start and at the end has no beats.
  const strong = chain.map(i => Math.max(...flux.slice(Math.max(0, i - 2), i + 3)))
  const middle = strong.toSorted((a, b) => a - b)[strong.length >> 1] * 0.25
  const first = strong.findIndex(v => v > middle)
  const end = strong.findLastIndex(v => v > middle)
  const beats = chain.slice(Math.max(0, first), end + 1).map(i => (i * HOP + SIZE / 2) / rate)
  return { bpm: Math.round((600 * perSecond) / period) / 10, beats: beats.map(t => Math.round(t * 1000) / 1000) }
}
