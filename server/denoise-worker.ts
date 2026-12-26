// Removes noise from a voice. Runs over the sound in overlapping pieces, so that long files fit in memory.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { paths } from './paths.ts'

const { OfflineSpeechDenoiser } = createRequire(import.meta.url)('sherpa-onnx-node')
const [input, output, duration] = process.argv.slice(2)
const RATE = 48000
const PIECE = 20 * RATE
const OVERLAP = RATE / 2
const send = (progress: number) => process.stdout.write(JSON.stringify({ progress }) + '\n')

const denoiser = new OfflineSpeechDenoiser({ model: { dpdfnet: { model: paths.denoise }, numThreads: 4, provider: 'cpu', debug: 0 } })
if (denoiser.sampleRate !== RATE) throw new Error(`Unexpected sample rate ${denoiser.sampleRate}`)

const quiet = ['-hide_banner', '-loglevel', 'error']
const decoder = spawn(paths.ffmpeg, [...quiet, '-nostdin', '-i', input, '-map', '0:a:0', '-af', `aresample=${RATE}:async=1:first_pts=0`, '-ac', '1', '-f', 'f32le', 'pipe:1'],
  { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
const encoder = spawn(paths.ffmpeg, [...quiet, '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-c:a', 'flac', '-sample_fmt', 's16', output],
  { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true })
const finished = new Promise<number | null>(resolve => encoder.on('close', resolve))

const write = (samples: Float32Array) => new Promise<void>((resolve, reject) =>
  encoder.stdin.write(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength), error => (error ? reject(error) : resolve())))

function clean(samples: Float32Array) {
  const result: Float32Array = denoiser.run({ samples, sampleRate: RATE, enableExternalBuffer: false }).samples
  const out = new Float32Array(samples.length)
  out.set(result.subarray(0, samples.length))
  return out
}

let tail: Float32Array | null = null
let done = 0
/** Every piece but the last keeps its end, which is blended with the start of the next one. */
async function piece(samples: Float32Array, last: boolean) {
  const out = clean(samples)
  if (tail) for (let i = 0; i < Math.min(OVERLAP, out.length); i++) out[i] = (tail[i] * (OVERLAP - i) + out[i] * i) / OVERLAP
  const end = last ? out.length : out.length - OVERLAP
  tail = last ? null : out.slice(end)
  await write(out.subarray(0, end))
  done += end
  send(Math.min(0.99, done / RATE / Number(duration)))
}

let bytes: Buffer = Buffer.alloc(0)
const floats = (b: Buffer) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))
const chunks: Buffer[] = []
let have = 0
for await (const chunk of decoder.stdout) {
  chunks.push(chunk as Buffer)
  have += (chunk as Buffer).length
  // Waits for more than a piece, so the last one is never just the overlap.
  while (have >= (PIECE + OVERLAP) * 4) {
    bytes = Buffer.concat(chunks)
    await piece(floats(bytes.subarray(0, PIECE * 4)), false)
    const rest = bytes.subarray((PIECE - OVERLAP) * 4)
    chunks.length = 0
    chunks.push(rest)
    have = rest.length
  }
}
bytes = Buffer.concat(chunks)
if (bytes.length >= 4) await piece(floats(bytes.subarray(0, bytes.length - (bytes.length % 4))), true)
encoder.stdin.end()
if ((await finished) !== 0) throw new Error('Encoding failed')
process.exit(0)
