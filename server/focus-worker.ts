// Finds where the person is, five times a second, so that a frame of another shape can keep them inside.
import { spawn } from 'node:child_process'
import * as ort from 'onnxruntime-node'
import { paths } from './paths.ts'

const [input, widthS, heightS, fromS, toS, frameS] = process.argv.slice(2)
const RATE = 5
const aspect = Number(widthS) / Number(heightS)
const [from, to, frame] = [fromS, toS, frameS].map(Number)
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2)
const w = even(aspect >= 1 ? 384 : 384 * aspect)
const h = even(aspect >= 1 ? 384 / aspect : 384)
/** Part of the picture that fits into the new frame, along each side. */
const seenX = Math.min(1, frame / aspect)
const seenY = Math.min(1, aspect / frame)
const total = Math.max(1, Math.round((to - from) * RATE))

const options = { graphOptimizationLevel: 'all', logSeverityLevel: 3 } as const
const session = await ort.InferenceSession.create(paths.matting, { ...options, executionProviders: ['dml'] }).catch(() => ort.InferenceSession.create(paths.matting, { ...options, executionProviders: ['cpu'] }))
const ratio = new ort.Tensor('float32', [1], [1])
const empty = () => new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1])
let memory = [empty(), empty(), empty(), empty()]
const planes = new Float32Array(3 * w * h)

async function person(rgb: Buffer) {
  const n = w * h
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) planes[c * n + i] = rgb[i * 3 + c] / 255
  const [r1i, r2i, r3i, r4i] = memory
  const out = await session.run({ src: new ort.Tensor('float32', planes, [1, 3, h, w]), r1i, r2i, r3i, r4i, downsample_ratio: ratio }, ['pha', 'r1o', 'r2o', 'r3o', 'r4o'])
  memory = [out.r1o, out.r2o, out.r3o, out.r4o] as typeof memory
  return out.pha.data as Float32Array
}

interface Spot {
  x: number
  y: number
}
let before = 0.5
/** Centre of the window that holds the most of a person. With several people it stays near the one from before. */
function spot(alpha: Float32Array): Spot | null {
  const columns = new Float32Array(w)
  let sum = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = alpha[y * w + x]
    if (a < 0.5) continue
    columns[x] += a
    sum += a
  }
  if (sum < w * h * 0.006) return null
  const size = Math.max(1, Math.round(w * seenX))
  let inside = 0
  let best = -1
  let start = 0
  for (let x = 0; x < w; x++) {
    inside += columns[x] - (columns[x - size] ?? 0)
    if (x < size - 1) continue
    const score = inside * (1 - 0.25 * Math.abs((x - size / 2) / w - before))
    if (score > best) {
      best = score
      start = x - size + 1
    }
  }
  let mass = 0
  let centre = 0
  for (let x = start; x < start + size; x++) {
    mass += columns[x]
    centre += columns[x] * (x + 0.5)
  }
  const x = centre / mass / w
  // The head matters more than the feet: the window begins a little above it.
  let top = 0
  search: for (; top < h; top++) {
    let row = 0
    for (let i = start; i < start + size; i++) if (alpha[top * w + i] > 0.5 && ++row > w * 0.015) break search
  }
  before = x
  return { x, y: Math.min(1 - seenY / 2, Math.max(seenY / 2, top / h + seenY * 0.42)) }
}

const decoder = spawn(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', String(from), '-t', String(to - from), '-i', input, '-map', '0:v:0', '-vf', `fps=${RATE}:start_time=0,scale=${w}:${h}:flags=area`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'],
  { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
process.on('SIGTERM', () => {
  decoder.kill()
  process.exit(1)
})

/** How much of the picture has each colour, as shares. */
function colours(rgb: Buffer) {
  const out = new Float32Array(512)
  for (let i = 0; i < rgb.length; i += 3) out[((rgb[i] >> 5) << 6) | ((rgb[i + 1] >> 5) << 3) | (rgb[i + 2] >> 5)] += 3 / rgb.length
  return out
}

const spots: (Spot | null)[] = []
const cuts: number[] = []
let old: Float32Array | null = null
const size = w * h * 3
let left = Buffer.alloc(0)
for await (const chunk of decoder.stdout) {
  left = Buffer.concat([left, chunk as Buffer])
  while (left.length >= size) {
    const rgb = Buffer.from(left.subarray(0, size))
    left = left.subarray(size)
    const now = colours(rgb)
    // A new shot has other colours. When the camera only turns, they stay about the same.
    if (old && now.reduce((n, v, i) => n + Math.abs(v - old![i]), 0) / 2 > 0.3) {
      cuts.push(spots.length)
      memory = [empty(), empty(), empty(), empty()]
      before = 0.5
    }
    if (!spots.length || cuts.at(-1) === spots.length) for (let i = 0; i < 3; i++) await person(rgb)
    spots.push(spot(await person(rgb)))
    old = now
    if (spots.length % 5 === 0) process.stdout.write(JSON.stringify({ progress: Math.min(0.99, spots.length / total) }) + '\n')
  }
}
if (!spots.length) throw new Error('No frames')

const middle = (list: number[]) => list.toSorted((a, b) => a - b)[list.length >> 1]
const boxes: number[] = []
let lost = 0
const limits = [0, ...cuts, spots.length]
for (let k = 0; k + 1 < limits.length; k++) {
  const shot = spots.slice(limits[k], limits[k + 1])
  // A person seen for a blink is more likely a mistake.
  if (shot.filter(s => s !== null).length < shot.length * 0.25) shot.fill(null)
  const known = shot.filter(s => s !== null)
  lost += shot.length - known.length
  // The frame does not follow every nod: while the person stays about in place, it stands still.
  let at: Spot = known.length ? { x: middle(known.slice(0, 8).map(s => s.x)), y: middle(known.slice(0, 8).map(s => s.y)) } : { x: 0.5, y: 0.5 }
  const free = { x: 0.16 * seenX, y: 0.16 * seenY }
  shot.forEach((_, i) => {
    const near = shot.slice(Math.max(0, i - 2), i + 3).filter(s => s !== null)
    if (near.length) {
      const now = { x: middle(near.map(s => s.x)), y: middle(near.map(s => s.y)) }
      at = { x: Math.min(now.x + free.x, Math.max(now.x - free.x, at.x)), y: Math.min(now.y + free.y, Math.max(now.y - free.y, at.y)) }
    }
    boxes.push(...[at.x - 0.5, at.y - 0.5, seenX * 0.6, seenY * 0.8].map(v => Math.round(v * 1e4) / 1e4))
  })
}
process.stdout.write(JSON.stringify({ result: { from, step: 1 / RATE, boxes, aspect, lost: lost / RATE, ...(cuts.length ? { shots: cuts.map(c => from + (c - 0.5) / RATE) } : {}) } }) + '\n')
process.exit(0)
