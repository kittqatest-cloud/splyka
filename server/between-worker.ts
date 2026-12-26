// Draws the frames that a slowed video is missing. Old frames stay as they are, new ones appear only in the slow parts.
import { spawn } from 'node:child_process'
import * as ort from 'onnxruntime-node'
import { paths } from './paths.ts'

const [input, output, widthS, heightS, oldS, newS, fromS, lengthS, slowS] = process.argv.slice(2)
const send = (progress: number) => process.stdout.write(JSON.stringify({ progress }) + '\n')
const [w, h, oldFps, newFps, from, length] = [widthS, heightS, oldS, newS, fromS, lengthS].map(Number)
const slow = JSON.parse(slowS) as [number, number][]
const n = w * h
const total = Math.max(1, Math.round(length * newFps))

const options = { graphOptimizationLevel: 'all', logSeverityLevel: 3 } as const
const session = await ort.InferenceSession.create(paths.between, { ...options, executionProviders: ['dml'] })
  .catch(() => ort.InferenceSession.create(paths.between, { ...options, executionProviders: ['cpu'] }))

/** Both frames in the layout of the model: first the planes of the earlier one, then of the later one. */
const pair = new Float32Array(6 * n)
function fill(rgb: Buffer, half: 0 | 1) {
  let r = half * 3 * n
  let g = r + n
  let b = g + n
  for (let p = 0; p < 3 * n; p += 3) {
    pair[r++] = rgb[p] / 255
    pair[g++] = rgb[p + 1] / 255
    pair[b++] = rgb[p + 2] / 255
  }
}
async function draw(phase: number) {
  const result = (await session.run({
    input: new ort.Tensor('float32', pair, [1, 6, h, w]),
    timestep: new ort.Tensor('float32', new Float32Array([phase]), []),
  })).output.data as Float32Array
  const out = Buffer.allocUnsafe(3 * n)
  for (let i = 0, p = 0; i < n; i++, p += 3) {
    out[p] = Math.max(0, Math.min(255, result[i] * 255 + 0.5))
    out[p + 1] = Math.max(0, Math.min(255, result[n + i] * 255 + 0.5))
    out[p + 2] = Math.max(0, Math.min(255, result[2 * n + i] * 255 + 0.5))
  }
  return out
}

/** A cut inside the file: the pictures differ and so do their colours. Fast movement changes only the first. */
function isCut(a: Buffer, b: Buffer) {
  const colours = new Int32Array(512)
  let difference = 0
  let count = 0
  const bin = (f: Buffer, p: number) => ((f[p] >> 5) << 6) | ((f[p + 1] >> 5) << 3) | (f[p + 2] >> 5)
  for (let p = 0; p < a.length; p += 3 * 13) {
    difference += Math.abs(a[p + 1] - b[p + 1])
    colours[bin(a, p)]++
    colours[bin(b, p)]--
    count++
  }
  return difference / count > 20 && colours.reduce((sum, v) => sum + Math.abs(v), 0) / (2 * count) > 0.35
}

const decoder = spawn(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin',
  // A quarter of a frame earlier: rounding must not skip the first frame.
  '-ss', String(Math.max(0, from - 0.25 / oldFps)), '-i', input, '-map', '0:V:0', '-vf', `fps=${oldFps}:start_time=0,scale=${w}:${h}`,
  '-frames:v', String(Math.ceil(length * oldFps) + 1), '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
const encoder = spawn(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-r', String(newFps), '-i', 'pipe:0',
  '-ss', String(from), '-t', String(total / newFps), '-i', input, '-map', '0:v', '-map', '1:a:0?', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', String(Math.round(newFps)), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
  '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', output], { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true })
const finished = new Promise<number | null>(resolve => encoder.on('close', resolve))
const write = (data: Buffer) => new Promise<void>((resolve, reject) => encoder.stdin.write(data, error => (error ? reject(error) : resolve())))

async function* frames() {
  let frame = Buffer.allocUnsafe(3 * n)
  let have = 0
  for await (const chunk of decoder.stdout as AsyncIterable<Buffer>) {
    for (let at = 0; at < chunk.length;) {
      const part = Math.min(frame.length - have, chunk.length - at)
      chunk.copy(frame, have, at, at + part)
      have += part
      at += part
      if (have < frame.length) continue
      yield frame
      frame = Buffer.allocUnsafe(3 * n)
      have = 0
    }
  }
}

const EDGE = 0.02
let made = 0
/** Writes the new moments between the old frame `index` and the next one. */
async function between(a: Buffer, b: Buffer | null, index: number) {
  let ready = false
  let cut = false
  for (; made < total; made++) {
    const phase = (made * oldFps) / newFps - index
    if (phase >= 1 - EDGE && b) break
    const moment = from + made / newFps
    let picture = a
    if (b && phase > EDGE && slow.some(([x, y]) => moment >= x - 1e-6 && moment <= y + 1e-6)) {
      if (!ready) {
        ready = true
        cut = isCut(a, b)
        if (!cut) {
          fill(a, 0)
          fill(b, 1)
        }
      }
      picture = cut ? (phase < 0.5 ? a : b) : await draw(phase)
    }
    await write(picture)
    send(Math.min(0.99, made / total))
  }
}

let previous: Buffer | null = null
let index = 0
for await (const frame of frames()) {
  if (previous) await between(previous, frame, index++)
  previous = frame
}
if (previous) await between(previous, null, index)
encoder.stdin.end()
if (!made || (await finished) !== 0) throw new Error('Encoding failed')
process.exit(0)
