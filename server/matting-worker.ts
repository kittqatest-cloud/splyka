// Finds the person in every frame. The mask is made at a reduced size and joined with the original colours.
import { spawn } from 'node:child_process'
import * as ort from 'onnxruntime-node'
import { paths } from './paths.ts'

const [input, output, kind, widthS, heightS, fpsS, durationS] = process.argv.slice(2)
const send = (progress: number) => process.stdout.write(JSON.stringify({ progress }) + '\n')
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2)
const fit = (limit: number) => {
  const k = Math.min(1, limit / Math.max(Number(widthS), Number(heightS)))
  return [even(Number(widthS) * k), even(Number(heightS) * k)]
}
const [w, h] = fit(1280)
const [outW, outH] = fit(kind === 'image' ? 4096 : 1920)
const fps = Math.min(60, Number(fpsS) || 30)
const total = kind === 'image' ? 1 : Math.max(1, Math.round(Number(durationS) * fps))

async function load() {
  const options = { graphOptimizationLevel: 'all', logSeverityLevel: 3 } as const
  try {
    return await ort.InferenceSession.create(paths.matting, { ...options, executionProviders: ['dml'] })
  } catch {
    return ort.InferenceSession.create(paths.matting, { ...options, executionProviders: ['cpu'] })
  }
}
const session = await load()
const ratio = new ort.Tensor('float32', [Math.min(1, (kind === 'image' ? 320 : 400) / Math.max(w, h))], [1])
const outputs = ['pha', 'r1o', 'r2o', 'r3o', 'r4o']
const empty = () => new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1])
let memory = [empty(), empty(), empty(), empty()]
const planes = new Float32Array(3 * w * h)

async function mask(rgb: Buffer) {
  const n = w * h
  for (let i = 0, p = 0; i < n; i++, p += 3) {
    planes[i] = rgb[p] / 255
    planes[n + i] = rgb[p + 1] / 255
    planes[2 * n + i] = rgb[p + 2] / 255
  }
  const src = new ort.Tensor('float32', planes, [1, 3, h, w])
  const [r1i, r2i, r3i, r4i] = memory
  const result = await session.run({ src, r1i, r2i, r3i, r4i, downsample_ratio: ratio }, outputs)
  memory = [result.r1o, result.r2o, result.r3o, result.r4o] as typeof memory
  const alpha = result.pha.data as Float32Array
  const out = Buffer.allocUnsafe(n)
  // Almost clear pixels are dropped and almost solid ones filled, otherwise a faint halo stays around the person.
  for (let i = 0; i < n; i++) out[i] = Math.max(0, Math.min(255, ((alpha[i] - 0.1) / 0.85) * 255 + 0.5))
  return out
}

const quiet = ['-hide_banner', '-loglevel', 'error', '-nostdin']
const timing = kind === 'image' ? '' : `fps=${fps}:start_time=0,`
const decoder = spawn(paths.ffmpeg, [...quiet, '-i', input, '-map', '0:v:0', '-vf', `${timing}scale=${w}:${h}:flags=area`,
  ...(kind === 'image' ? ['-frames:v', '1'] : []), '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
const encoding = kind === 'image'
  ? ['-frames:v', '1', '-pix_fmt', 'rgba']
  : ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-deadline', 'realtime', '-cpu-used', '7', '-row-mt', '1', '-threads', '8', '-crf', '24', '-b:v', '0', '-g', '60', '-auto-alt-ref', '0']
// The hidden background becomes flat black: otherwise it would take most of the file. The kept area is a little wider
// than the mask, so that no black gets into the soft edge. In RGB one mask serves all three planes.
const graph = [
  `[1:v:0]${timing}scale=${outW}:${outH},format=gbrp,split[c][d]`,
  `[0:v]scale=${outW}:${outH}:flags=bicubic,split[a][m]`,
  "[m]lut=y='if(gt(val,2),255,0)',dilation,dilation,dilation,dilation,format=gbrp[keep]",
  '[d]lutrgb=r=0:g=0:b=0[black]',
  '[black][c][keep]maskedmerge[flat]',
  `[flat][a]alphamerge${kind === 'image' ? '' : ',scale=out_color_matrix=bt709:out_range=tv,format=yuva420p'}`,
].join(';')
const encoder = spawn(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0', '-i', input,
  '-filter_complex', graph, '-an', ...encoding, output],
  { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true })
const finished = new Promise<number | null>(resolve => encoder.on('close', resolve))
process.on('SIGTERM', () => {
  decoder.kill()
  encoder.kill()
  process.exit(1)
})

const write = (data: Buffer) => new Promise<void>((resolve, reject) => encoder.stdin.write(data, error => (error ? reject(error) : resolve())))
const size = w * h * 3
let parts: Buffer[] = []
let have = 0
let count = 0
for await (const chunk of decoder.stdout) {
  parts.push(chunk as Buffer)
  have += (chunk as Buffer).length
  while (have >= size) {
    const all = Buffer.concat(parts)
    const frame = all.subarray(0, size)
    parts = [all.subarray(size)]
    have -= size
    // The model relies on earlier frames, so the first one goes through it several times. Without that, clothes are
    // half transparent at the start of a video and in still pictures.
    if (!count) for (let i = 0; i < 5; i++) await mask(frame)
    await write(await mask(frame))
    if (++count % 5 === 0) send(Math.min(0.99, count / total))
  }
}
encoder.stdin.end()
if (!count || (await finished) !== 0) throw new Error('Encoding failed')
process.exit(0)
