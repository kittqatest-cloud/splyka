// Watches a video up to four times a second, or a photo once: how sharp, light and lively the picture is, and how much of it are people.
// The automatic edit chooses its moments by these numbers.
import { spawn } from 'node:child_process'
import type { Look } from '../shared/types.ts'
import { paths } from './paths.ts'

const [input, kind, widthS, heightS, durationS, withPeople] = process.argv.slice(2)
/** Looks per second; a long recording gets fewer, so that nobody waits for minutes. */
const RATE = Math.min(4, 480 / Math.max(1, Number(process.argv[6])))
const still = kind === 'image'
const aspect = Number(widthS) / Number(heightS)
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2)
const w = even(aspect >= 1 ? 320 : 320 * aspect)
const h = even(aspect >= 1 ? 320 / aspect : 320)
const n = w * h
const total = still ? 1 : Math.max(1, Math.round(Number(durationS) * RATE))

/** Share of the picture taken by people, the middle and the top of the most visible one, or null when there is nobody. */
let people: (rgb: Buffer) => Promise<[number, number, number, number] | null> = async () => null
let forget = () => {}
if (withPeople === '1') {
  const ort = await import('onnxruntime-node')
  const options = { graphOptimizationLevel: 'all', logSeverityLevel: 3 } as const
  const session = await ort.InferenceSession.create(paths.matting, { ...options, executionProviders: ['dml'] }).catch(() => ort.InferenceSession.create(paths.matting, { ...options, executionProviders: ['cpu'] }))
  const ratio = new ort.Tensor('float32', [1], [1])
  const empty = () => new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1])
  let memory = [empty(), empty(), empty(), empty()]
  let fresh = true
  let place = 0.5
  forget = () => {
    memory = [empty(), empty(), empty(), empty()]
    fresh = true
    place = 0.5
  }
  const planes = new Float32Array(3 * n)
  people = async rgb => {
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) planes[c * n + i] = rgb[i * 3 + c] / 255
    let alpha = new Float32Array()
    // The network gets used to a new shot during the first looks.
    for (let k = 0; k < (fresh ? 3 : 1); k++) {
      const [r1i, r2i, r3i, r4i] = memory
      const out = await session.run({ src: new ort.Tensor('float32', planes, [1, 3, h, w]), r1i, r2i, r3i, r4i, downsample_ratio: ratio }, ['pha', 'r1o', 'r2o', 'r3o', 'r4o'])
      memory = [out.r1o, out.r2o, out.r3o, out.r4o] as typeof memory
      alpha = out.pha.data as Float32Array<ArrayBuffer>
    }
    fresh = false
    const columns = new Float32Array(w)
    let sum = 0
    for (let i = 0; i < n; i++) if (alpha[i] > 0.5) {
      sum++
      columns[i % w]++
    }
    if (sum < n * 0.008) return null
    // With several people a narrow frame goes to the one who fills it best, and stays there.
    const size = Math.max(1, Math.round(w * (aspect >= 1 ? 0.32 : 1)))
    let inside = 0, best = -1, start = 0
    for (let x = 0; x < w; x++) {
      inside += columns[x] - (columns[x - size] ?? 0)
      const score = inside * (1 - 0.25 * Math.abs((x - size / 2) / w - place))
      if (x >= size - 1 && score > best) [best, start] = [score, x - size + 1]
    }
    let mass = 0, middle = 0
    for (let x = start; x < start + size; x++) {
      mass += columns[x]
      middle += columns[x] * (x + 0.5)
    }
    place = middle / mass / w
    let top = 0
    search: for (; top < h; top++) for (let i = start, row = 0; i < start + size; i++) if (alpha[top * w + i] > 0.5 && ++row > w * 0.015) break search
    return [sum / n, place, top / h, mass / sum]
  }
}

const decoder = spawn(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', input, '-map', '0:v:0', '-vf', `${still ? '' : `fps=${RATE}:start_time=0,`}scale=${w}:${h}:flags=area`, ...(still ? ['-frames:v', '1'] : []), '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'],
  { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
process.on('SIGTERM', () => {
  decoder.kill()
  process.exit(1)
})

const look: Look = { step: 1 / RATE, sharp: [], light: [], motion: [], people: [], x: [], y: [], held: [], shots: [], colours: Array(64).fill(0), hash: '' }
const round = (v: number) => Math.round(v * 1e4) / 1e4
let before: Float32Array | null = null
let colours: Float32Array | null = null

/** Which of two neighbours in a 9 by 8 picture is lighter. Almost equal photos give almost equal answers. */
function hashOf(luma: Float32Array) {
  const small = new Float32Array(72)
  for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) {
    const [x0, x1, y0, y1] = [Math.floor(x * w / 9), Math.floor((x + 1) * w / 9), Math.floor(y * h / 8), Math.floor((y + 1) * h / 8)]
    let sum = 0
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) sum += luma[j * w + i]
    small[y * 9 + x] = sum / Math.max(1, (x1 - x0) * (y1 - y0))
  }
  let bits = ''
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += small[y * 9 + x] < small[y * 9 + x + 1] ? '1' : '0'
  return bits
}

async function watch(rgb: Buffer) {
  const luma = new Float32Array(n)
  const now = new Float32Array(512)
  let mean = 0
  for (let i = 0; i < n; i++) {
    const [r, g, b] = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]]
    luma[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255
    mean += luma[i] / n
    now[((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)] += 1 / n
    look.colours[((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6)] += 1 / n
  }
  let spread = 0
  for (let i = 0; i < n; i++) spread += (luma[i] - mean) ** 2 / n
  // Edges against the contrast of the picture: a blurred one has contrast but no edges. The sharpest tenth counts, the background may be soft.
  const edges: number[] = []
  for (let y = 1; y < h - 1; y += 1) for (let x = 1 + (y % 2); x < w - 1; x += 2) {
    const i = y * w + x
    edges.push(Math.abs(4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - w] - luma[i + w]))
  }
  edges.sort((a, b) => b - a)
  const top = edges.slice(0, Math.ceil(edges.length / 10)).reduce((s, v) => s + v, 0) / Math.ceil(edges.length / 10)
  look.sharp.push(round(top / (Math.sqrt(spread) + 0.05)))
  look.light.push(round(mean))
  const cut = colours !== null && now.reduce((s, v, i) => s + Math.abs(v - colours![i]), 0) / 2 > 0.35
  if (cut) {
    look.shots.push(round((look.light.length - 1.5) / RATE))
    forget()
  }
  look.motion.push(before && !cut ? round(luma.reduce((s, v, i) => s + Math.abs(v - before![i]), 0) / n / (Math.sqrt(spread) + 0.05)) : 0)
  const someone = await people(rgb)
  look.people.push(round(someone?.[0] ?? 0))
  look.x.push(round(someone?.[1] ?? 0.5))
  look.y.push(round(someone?.[2] ?? 0.5))
  look.held.push(round(someone?.[3] ?? 0))
  if (!look.hash) look.hash = hashOf(luma)
  before = luma
  colours = now
}

const size = n * 3
let left = Buffer.alloc(0)
for await (const chunk of decoder.stdout) {
  left = Buffer.concat([left, chunk as Buffer])
  while (left.length >= size) {
    await watch(Buffer.from(left.subarray(0, size)))
    left = left.subarray(size)
    if (look.light.length % 8 === 0) process.stdout.write(JSON.stringify({ progress: Math.min(0.99, look.light.length / total) }) + '\n')
  }
}
if (!look.light.length) throw new Error('No frames')
look.colours = look.colours.map(v => round(v / look.light.length))
if (look.motion.length > 1) look.motion[0] = look.motion[1]
process.stdout.write(JSON.stringify({ look }) + '\n')
process.exit(0)
