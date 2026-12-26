// Enlarges a picture or a stretch of a video. The model makes everything four times larger, FFmpeg brings it to the wanted size.
import { spawn } from 'node:child_process'
import * as ort from 'onnxruntime-node'
import { paths } from './paths.ts'

const [input, output, kind, widthS, heightS, outWS, outHS, fpsS, fromS, lengthS] = process.argv.slice(2)
const send = (progress: number) => process.stdout.write(JSON.stringify({ progress }) + '\n')
const w = Number(widthS)
const h = Number(heightS)
const still = kind === 'image'
const fps = Number(fpsS) || 30
const total = still ? 1 : Math.max(1, Math.round(Number(lengthS) * fps))

const X = 4
/** Pieces keep the memory of the graphics card free. They overlap, so no seams are left. */
const MARGIN = 12
const pieces = (size: number) => {
  const count = Math.ceil(Math.max(1, size - 2 * MARGIN) / (640 - 2 * MARGIN))
  const length = Math.min(size, Math.ceil((size - 2 * MARGIN) / count) + 2 * MARGIN)
  const starts = Array.from({ length: count }, (_, i) => (count === 1 ? 0 : Math.round((i * (size - length)) / (count - 1))))
  return { length, starts }
}
const cols = pieces(w)
const rows = pieces(h)

async function load() {
  const options = { graphOptimizationLevel: 'all', logSeverityLevel: 3 } as const
  try {
    return await ort.InferenceSession.create(paths.upscale, { ...options, executionProviders: ['dml'] })
  } catch {
    return ort.InferenceSession.create(paths.upscale, { ...options, executionProviders: ['cpu'] })
  }
}
const session = await load()

async function enlarge(rgb: Buffer, tick: (part: number) => void) {
  const out = Buffer.allocUnsafe(w * X * h * X * 3)
  const [tw, th] = [cols.length, rows.length]
  const n = tw * th
  const big = n * X * X
  let done = 0
  for (const [r, y0] of rows.starts.entries()) for (const [c, x0] of cols.starts.entries()) {
    const data = new Float32Array(3 * n)
    for (let y = 0, i = 0; y < th; y++) {
      let p = ((y0 + y) * w + x0) * 3
      for (let x = 0; x < tw; x++, i++, p += 3) {
        data[i] = rgb[p] / 255
        data[n + i] = rgb[p + 1] / 255
        data[2 * n + i] = rgb[p + 2] / 255
      }
    }
    const result = (await session.run({ input: new ort.Tensor('float32', data, [1, 3, th, tw]) })).output.data as Float32Array
    // Every piece writes up to the middle of the overlap with the next one.
    const left = c ? Math.round((cols.starts[c - 1] + tw + x0) / 2) - x0 : 0
    const right = c < cols.starts.length - 1 ? Math.round((x0 + tw + cols.starts[c + 1]) / 2) - x0 : tw
    const top = r ? Math.round((rows.starts[r - 1] + th + y0) / 2) - y0 : 0
    const bottom = r < rows.starts.length - 1 ? Math.round((y0 + th + rows.starts[r + 1]) / 2) - y0 : th
    for (let y = top * X; y < bottom * X; y++) {
      let i = y * tw * X + left * X
      let p = ((y0 * X + y) * w * X + (x0 + left) * X) * 3
      for (let x = left * X; x < right * X; x++, i++, p += 3) {
        out[p] = Math.max(0, Math.min(255, result[i] * 255 + 0.5))
        out[p + 1] = Math.max(0, Math.min(255, result[big + i] * 255 + 0.5))
        out[p + 2] = Math.max(0, Math.min(255, result[2 * big + i] * 255 + 0.5))
      }
    }
    tick(++done / (rows.starts.length * cols.starts.length))
  }
  return out
}

const quiet = ['-hide_banner', '-loglevel', 'error', '-nostdin']
const stretch = still ? [] : ['-ss', fromS]
const decoder = spawn(paths.ffmpeg, [...quiet, ...stretch, '-i', input, '-map', '0:V:0', '-vf', `${still ? '' : `fps=${fps}:start_time=0,`}scale=${w}:${h}`,
  '-frames:v', String(total), '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
const size = `scale=${outWS}:${outHS}:flags=lanczos`
const encoding = still
  ? ['-i', input, '-filter_complex', `[0:v]${size},format=rgba[a];[1:v]scale=${outWS}:${outHS}:flags=lanczos,format=rgba,alphaextract[m];[a][m]alphamerge`, '-frames:v', '1']
  : [...stretch, '-t', String(total / fps), '-i', input, '-map', '0:v', '-map', '1:a:0?', '-vf', `${size}:out_color_matrix=bt709:out_range=tv,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', String(Math.round(fps * 2)), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart']
const encoder = spawn(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w * X}x${h * X}`, '-r', String(fps), '-i', 'pipe:0', ...encoding, output],
  { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true })
const finished = new Promise<number | null>(resolve => encoder.on('close', resolve))
const write = (data: Buffer) => new Promise<void>((resolve, reject) => encoder.stdin.write(data, error => (error ? reject(error) : resolve())))

const frame = Buffer.allocUnsafe(w * h * 3)
let have = 0
let count = 0
for await (const chunk of decoder.stdout as AsyncIterable<Buffer>) {
  for (let at = 0; at < chunk.length;) {
    const part = Math.min(frame.length - have, chunk.length - at)
    chunk.copy(frame, have, at, at + part)
    have += part
    at += part
    if (have < frame.length) continue
    await write(await enlarge(frame, piece => send(Math.min(0.99, (count + piece) / total))))
    count++
    have = 0
  }
}
encoder.stdin.end()
if (!count || (await finished) !== 0) throw new Error('Encoding failed')
process.exit(0)
