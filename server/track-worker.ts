// Follows one object through a video: from the chosen frame to the end, then from it back to the beginning.
import { spawn } from 'node:child_process'
import * as ort from 'onnxruntime-node'
import { paths } from './paths.ts'

const [input, widthS, heightS, fpsS, fromS, toS, atS, boxS] = process.argv.slice(2)
const send = (m: object) => process.stdout.write(JSON.stringify(m) + '\n')
const k = Math.min(1, 960 / Math.max(Number(widthS), Number(heightS)))
const W = Math.max(2, Math.round((Number(widthS) * k) / 2) * 2)
const H = Math.max(2, Math.round((Number(heightS) * k) / 2) * 2)
const fps = Number(fpsS)
const first = Math.ceil(Number(fromS) * fps - 1e-6)
const last = Math.max(first, Math.floor(Number(toS) * fps + 1e-6))
const pick = Math.min(last, Math.max(first, Math.round(Number(atS) * fps)))

const TEMPLATE = 128
const SEARCH = 256
const GRID = 16
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]
/** Below this score the object counts as lost: the box stays, and the search goes on around it. */
const SURE = 0.3
const window = Array.from({ length: GRID }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 1)) / (GRID + 1)))

/** Centre and size in pixels of the reduced frame. */
interface Box { x: number; y: number; w: number; h: number }

/** Cuts a square around the box. Large cuts are averaged, so that small detail does not turn into noise. */
function crop(frame: Buffer, box: Box, side: number, size: number) {
  const out = new Float32Array(3 * size * size)
  const step = side / size
  const samples = Math.max(1, Math.min(4, Math.round(step)))
  const n = size * size
  for (let j = 0, i = 0; j < size; j++) for (let c = 0; c < size; c++, i++) {
    const sum = [0, 0, 0]
    for (let a = 0; a < samples; a++) for (let b = 0; b < samples; b++) {
      const x = box.x - side / 2 + (c + (b + 0.5) / samples) * step - 0.5
      const y = box.y - side / 2 + (j + (a + 0.5) / samples) * step - 0.5
      const x0 = Math.floor(x)
      const y0 = Math.floor(y)
      if (x0 < 0 || y0 < 0 || x0 >= W - 1 || y0 >= H - 1) continue
      const p = (y0 * W + x0) * 3
      const u = x - x0
      const v = y - y0
      for (let ch = 0; ch < 3; ch++)
        sum[ch] += (frame[p + ch] * (1 - u) + frame[p + 3 + ch] * u) * (1 - v) + (frame[p + W * 3 + ch] * (1 - u) + frame[p + W * 3 + 3 + ch] * u) * v
    }
    for (let ch = 0; ch < 3; ch++) out[ch * n + i] = (sum[ch] / (samples * samples) / 255 - MEAN[ch]) / STD[ch]
  }
  return new ort.Tensor('float32', out, [1, 3, size, size])
}

/** Frames of a stretch of the video, decoded at the reduced size. */
async function* read(from: number, count: number) {
  const child = spawn(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', String(Math.max(0, (from - 0.25) / fps)), '-i', input, '-map', '0:V:0',
    '-vf', `fps=${fps}:start_time=0,scale=${W}:${H}:flags=area`, '-frames:v', String(count), '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
  process.once('SIGTERM', () => child.kill())
  const size = W * H * 3
  let frame = Buffer.allocUnsafe(size)
  let have = 0
  for await (const chunk of child.stdout) {
    for (let at = 0; at < chunk.length;) {
      const part = Math.min(size - have, chunk.length - at)
      chunk.copy(frame, have, at, at + part)
      have += part
      at += part
      if (have < size) continue
      yield frame
      frame = Buffer.allocUnsafe(size)
      have = 0
    }
  }
}

const session = await ort.InferenceSession.create(paths.tracking, { graphOptimizationLevel: 'all', logSeverityLevel: 3, executionProviders: ['cpu'] })
const [bx, by, bw, bh] = JSON.parse(boxS) as number[]
const chosen: Box = { x: (bx + 0.5) * W, y: (by + 0.5) * H, w: bw * W, h: bh * H }
const boxes = new Map<number, Box>([[pick, chosen]])
let template: ort.Tensor | undefined
let lost = 0
let done = 0

async function follow(frame: Buffer, before: Box): Promise<Box> {
  const side = Math.ceil(Math.sqrt(before.w * before.h) * 4)
  const result = await session.run({ template: template!, search: crop(frame, before, side, SEARCH) })
  const score = result.output1.data as Float32Array
  const sizes = result.output2.data as Float32Array
  const shift = result.output3.data as Float32Array
  let best = 0
  let top = -1
  for (let i = 0; i < GRID * GRID; i++) {
    const v = score[i] * window[i % GRID] * window[Math.floor(i / GRID)]
    if (v > top) {
      top = v
      best = i
    }
  }
  if (++done % 10 === 0) send({ progress: Math.min(0.99, done / (last - first + 1)) })
  if (score[best] < SURE) {
    lost++
    return before
  }
  const n = GRID * GRID
  return {
    x: before.x + (((best % GRID) + shift[best]) / GRID - 0.5) * side,
    y: before.y + ((Math.floor(best / GRID) + shift[n + best]) / GRID - 0.5) * side,
    w: Math.max(4, sizes[best] * side), h: Math.max(4, sizes[n + best] * side),
  }
}

let box = chosen
let index = pick
for await (const frame of read(pick, last - pick + 1)) {
  if (!template) template = crop(frame, chosen, Math.ceil(Math.sqrt(chosen.w * chosen.h) * 2), TEMPLATE)
  else boxes.set(index, (box = await follow(frame, box)))
  index++
}
if (!template) throw new Error('No frames')
// Video cannot be read backwards, so the part before the chosen frame goes in short pieces.
box = chosen
for (let end = pick; end > first;) {
  const from = Math.max(first, end - Math.ceil(fps * 2))
  const frames: Buffer[] = []
  for await (const frame of read(from, end - from)) frames.push(frame)
  for (let i = frames.length - 1; i >= 0; i--) boxes.set(from + i, (box = await follow(frames[i], box)))
  end = from
}

// The size found by the model does not match the hand drawn box exactly, so it is brought to it by its value near the chosen frame.
const near = [...boxes].filter(([i]) => i !== pick && Math.abs(i - pick) <= 3).map(([, b]) => b)
const mean = (key: keyof Box) => (near.length ? near.reduce((n, b) => n + b[key], 0) / near.length : chosen[key])
const fitW = chosen.w / mean('w')
const fitH = chosen.h / mean('h')
const list: Box[] = []
for (let i = first; i <= last; i++) {
  const b = boxes.get(i) ?? list.at(-1) ?? chosen
  list.push(i === pick || !boxes.has(i) ? b : { ...b, w: b.w * fitW, h: b.h * fitH })
}
// Takes out the small shake of the model. The size changes more slowly than the place.
const soft = (key: keyof Box, sigma: number) => list.map((_, i) => {
  let [sum, weight] = [0, 0]
  for (let j = Math.max(0, i - 12); j <= Math.min(list.length - 1, i + 12); j++) {
    const w = Math.exp(-((i - j) ** 2) / (2 * sigma * sigma))
    sum += list[j][key] * w
    weight += w
  }
  return sum / weight
})
const [x, y, w, h] = [soft('x', 1.2), soft('y', 1.2), soft('w', 4), soft('h', 4)]
const short = (v: number) => Number(v.toFixed(5))
send({ result: { from: first / fps, step: 1 / fps, lost: Number((lost / fps).toFixed(2)), aspect: Number(widthS) / Number(heightS),
  boxes: list.flatMap((_, i) => [short(x[i] / W - 0.5), short(y[i] / H - 0.5), short(w[i] / W), short(h[i] / H)]) } })
process.exit(0)
