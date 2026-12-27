// Cuts one object out of a video or a picture. The network looks at six frames a second, the masks between them are moved along with the picture.
// Without arguments it stays and answers clicks: one JSON line in, one out.
import { execFile, spawn } from 'node:child_process'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { between, fitToEdges, small, type Small } from './masks.ts'
import { find, look, MASK, SIDE, Tracker, type Click, type Features } from './object-model.ts'
import { paths } from './paths.ts'

const run = promisify(execFile)
const quiet = ['-hide_banner', '-loglevel', 'error', '-nostdin']
const print = (message: object) => process.stdout.write(JSON.stringify(message) + '\n')

async function picture(before: string[], file: string) {
  const { stdout } = await run(paths.ffmpeg, [...quiet, ...before, '-i', file, '-map', '0:v:0', '-frames:v', '1', '-vf', `scale=${SIDE}:${SIDE}:flags=area`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'],
    { encoding: 'buffer', maxBuffer: 1 << 26, windowsHide: true })
  return stdout
}
/** Numbers of the network as bytes: 128 is the border of the object. */
const bytes = (mask: Float32Array) => Buffer.from(Uint8Array.from(mask.subarray(0, MASK * MASK), v => Math.max(0, Math.min(255, 128 + v * 12))))

const [input, output, kind, widthS, heightS, fpsS, fromS, lengthS, atS, clicksS, sound] = process.argv.slice(2)
if (!input) await answerClicks()
else await cutOut()
process.exit(0)

async function answerClicks() {
  let known = { key: '', features: null as unknown as Features }
  let idle = setTimeout(() => process.exit(0), 180000)
  for await (const line of createInterface({ input: process.stdin })) {
    clearTimeout(idle)
    const { id, file, at, still, clicks } = JSON.parse(line)
    try {
      const key = `${file}@${at}`
      if (known.key !== key) known = { key, features: await look(await picture(still ? [] : ['-ss', String(at)], file)) }
      const found = await find(known.features, clicks)
      print({ id, mask: bytes(found.mask).toString('base64') })
    } catch (error) {
      print({ id, error: String(error) })
    }
    idle = setTimeout(() => process.exit(0), 180000)
  }
}

async function cutOut() {
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2)
  const fit = (limit: number) => {
    const k = Math.min(1, limit / Math.max(Number(widthS), Number(heightS)))
    return [even(Number(widthS) * k), even(Number(heightS) * k)]
  }
  const still = kind === 'image'
  const [w, h] = fit(still ? 2048 : 1024)
  const [outW, outH] = fit(still ? 4096 : 1920)
  const fps = Math.min(60, Number(fpsS) || 30)
  const [from, length, at] = [fromS, lengthS, atS].map(Number)
  const clicks: Click[] = JSON.parse(clicksS)
  const total = still ? 1 : Math.max(1, Math.round(length * fps))
  const every = Math.max(1, Math.round(fps / 6))
  const chosen = still ? 0 : Math.min(total - 1, Math.max(0, Math.round((at - from) * fps)))
  // The first and the last frame are looked at as well: the ones next to them have nothing else to lean on.
  const looked = Array.from({ length: total }, (_, n) => n).filter(n => n % every === chosen % every || n === 0 || n === total - 1)
  const seek = still ? [] : ['-ss', fromS, '-t', lengthS]
  const timing = still ? '' : `fps=${fps}:start_time=0,`

  // The frames for the network lie on the disk: from the chosen one it goes forward and then back.
  const dir = `${output}-frames`
  await mkdir(dir, { recursive: true })
  const masks = new Map<number, Float32Array>()
  try {
    await run(paths.ffmpeg, [...quiet, ...seek, '-i', input, '-map', '0:v:0', '-vf', `${timing}select='eq(mod(n,${every}),${chosen % every})+eq(n,0)+eq(n,${total - 1})',scale=${SIDE}:${SIDE}:flags=area`, '-fps_mode', 'passthrough', '-q:v', '2', join(dir, '%05d.jpg')], { windowsHide: true })
    const count = (await readdir(dir)).length
    const middle = Math.min(count - 1, looked.indexOf(chosen))
    const read = (i: number) => picture([], join(dir, `${String(i + 1).padStart(5, '0')}.jpg`))
    const keep = (i: number, mask: Float32Array) => {
      masks.set(looked[i], Float32Array.from(mask.subarray(0, MASK * MASK), v => Math.max(-10, Math.min(10, v))))
      print({ progress: 0.8 * (masks.size / count) })
    }
    const features = await look(await read(middle))
    const start = await find(features, clicks)
    keep(middle, start.mask)
    for (const step of [1, -1]) {
      let tracker: Tracker | null = null
      for (let i = middle + step; i >= 0 && i < count; i += step) {
        tracker ??= await Tracker.start(features, start)
        keep(i, (await tracker.next(await look(await read(i)))).mask)
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }

  const decoder = spawn(paths.ffmpeg, [...quiet, ...seek, '-i', input, '-map', '0:v:0', '-vf', `${timing}scale=${w}:${h}:flags=area`, ...(still ? ['-frames:v', '1'] : []), '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
  const encoding = still ? ['-frames:v', '1', '-pix_fmt', 'rgba'] : ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-deadline', 'realtime', '-cpu-used', '7', '-row-mt', '1', '-threads', '8', '-crf', '22', '-b:v', '0', '-g', '60', '-auto-alt-ref', '0']
  // The same join as for the background removal: what is hidden becomes flat black and takes no space.
  const graph = [
    `[1:v:0]${timing}scale=${outW}:${outH},format=gbrp,split[c][d]`,
    `[0:v]scale=${outW}:${outH}:flags=bicubic,split[a][m]`,
    "[m]lut=y='if(gt(val,2),255,0)',dilation,dilation,dilation,dilation,format=gbrp[keep]",
    '[d]lutrgb=r=0:g=0:b=0[black]',
    '[black][c][keep]maskedmerge[flat]',
    `[flat][a]alphamerge${still ? '' : ',scale=out_color_matrix=bt709:out_range=tv,format=yuva420p'}[v]`,
  ].join(';')
  const encoder = spawn(paths.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0', ...seek, '-i', input,
    '-filter_complex', graph, '-map', '[v]', ...(sound === '1' ? ['-map', '1:a:0', '-c:a', 'libopus', '-b:a', '160k'] : []), ...encoding, output], { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true })
  const finished = new Promise<number | null>(resolve => encoder.on('close', resolve))
  process.on('SIGTERM', () => {
    decoder.kill()
    encoder.kill()
    process.exit(1)
  })

  const keys = [...masks.keys()].sort((a, b) => a - b)
  const views = new Map<number, Small>()
  /** Frames wait here until the next looked-at frame is known. */
  let waiting: { n: number; gray: Buffer }[] = []
  let done = 0
  const square = (gray: Buffer) => {
    const out = new Uint8Array(MASK * MASK)
    for (let y = 0; y < MASK; y++) for (let x = 0; x < MASK; x++) {
      const [x0, x1, y0, y1] = [Math.floor((x * w) / MASK), Math.max(1, Math.floor(((x + 1) * w) / MASK)), Math.floor((y * h) / MASK), Math.max(1, Math.floor(((y + 1) * h) / MASK))]
      let sum = 0
      let n = 0
      for (let j = y0; j < Math.max(y1, y0 + 1); j += 2) for (let i = x0; i < Math.max(x1, x0 + 1); i += 2) {
        sum += gray[j * w + i]
        n++
      }
      out[y * MASK + x] = sum / n
    }
    return small(out, MASK)
  }
  const flush = async () => {
    for (const { n, gray } of waiting) {
      const before = keys.findLast(k => k <= n)
      const after = keys.find(k => k >= n)
      let logits = masks.get(n)
      if (!logits) {
        const now = square(gray)
        const near = [before, after].filter(k => k !== undefined && views.has(k)) as number[]
        logits = between(now, near.map(k => ({ mask: masks.get(k)!, view: views.get(k)!, weight: near.length === 1 ? 1 : 1 - Math.abs(n - k) / (after! - before!) })))
      }
      const data = fitToEdges(logits, MASK, gray, w, h)
      await new Promise<void>((resolve, reject) => encoder.stdin.write(data, error => (error ? reject(error) : resolve())))
      if (++done % 5 === 0) print({ progress: 0.8 + 0.19 * (done / total) })
    }
    waiting = []
  }

  const size = w * h
  let parts: Buffer[] = []
  let have = 0
  let count = 0
  for await (const chunk of decoder.stdout) {
    parts.push(chunk as Buffer)
    have += (chunk as Buffer).length
    while (have >= size) {
      const all = Buffer.concat(parts)
      const gray = Buffer.from(all.subarray(0, size))
      parts = [all.subarray(size)]
      have -= size
      const n = count++
      waiting.push({ n, gray })
      if (!masks.has(n)) continue
      views.set(n, square(gray))
      await flush()
      for (const k of views.keys()) if (k < n) views.delete(k)
    }
  }
  await flush()
  encoder.stdin.end()
  if (!count || (await finished) !== 0) throw new Error('Encoding failed')
}
