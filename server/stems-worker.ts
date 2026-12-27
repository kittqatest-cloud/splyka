// Splits sound into the voice and everything else with HTDemucs. The network works on pieces of 7.8 seconds; neighbours overlap and are mixed.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import * as ort from 'onnxruntime-node'
import { fft } from '../shared/beats.ts'
import { paths } from './paths.ts'

const [input, voice, rest, durationS] = process.argv.slice(2)
const RATE = 44100
const PIECE = 343980
const SIZE = 4096
const HOP = 1024
const BINS = SIZE / 2
const FRAMES = 336
const STEP = Math.round(PIECE * 0.75)
/** Order of the instruments in the answer: drums, bass, other, vocals. */
const VOICE = 3
const total = Math.max(1, Math.round(Number(durationS) * RATE))

// Only the processor: through DirectML this network gives numbers that are thousands of times too large.
const session = await ort.InferenceSession.create(join(paths.tools, 'stems', 'htdemucs.onnx'), { graphOptimizationLevel: 'all', logSeverityLevel: 3, executionProviders: ['cpu'] })

const window = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE))
const scale = Math.sqrt(SIZE)
const re = new Float64Array(SIZE)
const im = new Float64Array(SIZE)
/** The network was trained on frames that begin this much before the piece, with the sound mirrored at the ends. */
const LEAD = 1536
const SPARE = 2
const mirror = (i: number, n: number) => (i < 0 ? -i : i >= n ? 2 * (n - 1) - i : i)

/** Spectrum of both channels: real and imaginary parts of the left one, then of the right one. */
function spectrum(mix: Float32Array) {
  const out = new Float32Array(4 * BINS * FRAMES)
  // Two real signals go through one transform.
  for (let f = 0; f < FRAMES; f++) {
    const at = f * HOP - LEAD + SPARE * HOP - SIZE / 2
    for (let i = 0; i < SIZE; i++) {
      const k = mirror(at + i, PIECE)
      re[i] = mix[k] * window[i]
      im[i] = mix[PIECE + k] * window[i]
    }
    fft(re, im)
    for (let b = 0; b < BINS; b++) {
      const o = (SIZE - b) % SIZE
      const place = b * FRAMES + f
      out[place] = (re[b] + re[o]) / 2 / scale
      out[BINS * FRAMES + place] = (im[b] - im[o]) / 2 / scale
      out[2 * BINS * FRAMES + place] = (im[b] + im[o]) / 2 / scale
      out[3 * BINS * FRAMES + place] = (re[o] - re[b]) / 2 / scale
    }
  }
  return out
}

/** Sound of the voice out of its spectrum. */
function sound(freq: Float32Array, from: number) {
  const out = new Float32Array(2 * PIECE)
  const weight = new Float32Array(PIECE)
  const part = (c: number, b: number, f: number) => freq[from + (c * BINS + b) * FRAMES + f]
  for (let f = 0; f < FRAMES; f++) {
    for (let b = 0; b <= BINS; b++) {
      const [lr, li, rr, ri] = b < BINS ? [part(0, b, f), part(1, b, f), part(2, b, f), part(3, b, f)] : [0, 0, 0, 0]
      // left + i * right, conjugated: a forward transform then works as the inverse one.
      re[b] = lr - ri
      im[b] = -(li + rr)
      if (b && b < BINS) {
        re[SIZE - b] = lr + ri
        im[SIZE - b] = -(rr - li)
      }
    }
    fft(re, im)
    const at = f * HOP - LEAD + SPARE * HOP - SIZE / 2
    for (let i = Math.max(0, -at); i < SIZE && at + i < PIECE; i++) {
      out[at + i] += (re[i] / scale) * window[i]
      out[PIECE + at + i] -= (im[i] / scale) * window[i]
      weight[at + i] += window[i] * window[i]
    }
  }
  for (let i = 0; i < PIECE; i++) {
    const w = Math.max(weight[i], 1e-3)
    out[i] /= w
    out[PIECE + i] /= w
  }
  return out
}

const quiet = ['-hide_banner', '-loglevel', 'error', '-nostdin']
const decoder = spawn(paths.ffmpeg, [...quiet, '-i', input, '-map', '0:a:0', '-ac', '2', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
const save = (target: string) => spawn(paths.ffmpeg, [...quiet, '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', 'pipe:0', '-ar', '48000', '-c:a', 'flac', '-sample_fmt', 's16', target], { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true })
const savers = [save(voice), save(rest)]
const ends = savers.map(s => new Promise<number | null>(resolve => s.on('close', resolve)))
process.on('SIGTERM', () => {
  for (const p of [decoder, ...savers]) p.kill()
  process.exit(1)
})
const send = (to: (typeof savers)[number], data: Float32Array) => new Promise<void>((resolve, reject) => to.stdin.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength), e => (e ? reject(e) : resolve())))

/** Sound that has been read and is still needed, both channels one after another in every pair. */
let have = new Float32Array(0)
let start = 0
let position = 0
/** Voice of the last pieces that still waits for its neighbour. */
let tail = new Float32Array(2 * PIECE)
let tailWeight = new Float32Array(PIECE)
const ramp = Float32Array.from({ length: PIECE }, (_, i) => Math.min(1, (Math.min(i, PIECE - 1 - i) + 1) / (PIECE - STEP)))

async function piece(final: boolean) {
  const mix = new Float32Array(2 * PIECE)
  const known = Math.min(PIECE, have.length / 2 - (position - start))
  for (let i = 0; i < known; i++) {
    mix[i] = have[(position - start + i) * 2]
    mix[PIECE + i] = have[(position - start + i) * 2 + 1]
  }
  // The network expects even loudness.
  let mean = 0
  let power = 0
  for (let i = 0; i < known; i++) mean += (mix[i] + mix[PIECE + i]) / 2 / known
  for (let i = 0; i < known; i++) power += ((mix[i] + mix[PIECE + i]) / 2 - mean) ** 2 / known
  const spread = Math.sqrt(power) + 1e-5
  const even = mix.map(v => (v - mean) / spread)
  let sung = new Float32Array(2 * PIECE)
  if (power > 1e-9) {
    const { freq, time } = await session.run({ mix: new ort.Tensor('float32', even, [1, 2, PIECE]), mag: new ort.Tensor('float32', spectrum(even), [1, 4, BINS, FRAMES]) })
    sung = sound(freq.data as Float32Array, VOICE * 4 * BINS * FRAMES)
    const direct = time.data as Float32Array
    for (let i = 0; i < 2 * PIECE; i++) sung[i] = (sung[i] + direct[VOICE * 2 * PIECE + i]) * spread
  }
  for (let i = 0; i < PIECE; i++) {
    tail[i] += sung[i] * ramp[i]
    tail[PIECE + i] += sung[PIECE + i] * ramp[i]
    tailWeight[i] += ramp[i]
  }
  const ready = final ? known : STEP
  const out = new Float32Array(ready * 2)
  const other = new Float32Array(ready * 2)
  for (let i = 0; i < ready; i++) for (let c = 0; c < 2; c++) {
    const v = tail[c * PIECE + i] / tailWeight[i]
    out[i * 2 + c] = v
    other[i * 2 + c] = mix[c * PIECE + i] - v
  }
  await Promise.all([send(savers[0], out), send(savers[1], other)])
  const next = new Float32Array(2 * PIECE)
  const nextWeight = new Float32Array(PIECE)
  for (let c = 0; c < 2; c++) next.set(tail.subarray(c * PIECE + STEP, (c + 1) * PIECE), c * PIECE)
  nextWeight.set(tailWeight.subarray(STEP))
  tail = next
  tailWeight = nextWeight
  position += STEP
  process.stdout.write(JSON.stringify({ progress: Math.min(0.99, position / total) }) + '\n')
}

let left = Buffer.alloc(0)
for await (const chunk of decoder.stdout) {
  const all = Buffer.concat([left, chunk as Buffer])
  const usable = all.length - (all.length % 8)
  left = all.subarray(usable)
  const fresh = new Float32Array(all.buffer.slice(all.byteOffset, all.byteOffset + usable))
  const drop = (position - start) * 2
  const joined = new Float32Array(have.length - drop + fresh.length)
  joined.set(have.subarray(drop))
  joined.set(fresh, have.length - drop)
  have = joined
  start = position
  // One piece is held back: the last one is shorter and closes the file.
  while (have.length / 2 - (position - start) > PIECE) await piece(false)
}
if (!have.length) throw new Error('No sound')
await piece(true)
for (const s of savers) s.stdin.end()
if ((await Promise.all(ends)).some(code => code !== 0)) throw new Error('Encoding failed')
process.exit(0)
