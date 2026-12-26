// Measures how the camera moves. FFmpeg finds the shift of many small fields between two frames,
// and one common movement is fitted to them. Fields on moving people and cars do not agree with the rest and are left out.
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Media, Motion } from '../shared/types.ts'
import { ffmpeg } from './ffmpeg.ts'
import { paths } from './paths.ts'

const LIMIT = 1280

/** Where a field was and by how much it has moved, in picture widths from the centre. */
interface Field { x: number; y: number; dx: number; dy: number }

export interface Movement { a: number; b: number; tx: number; ty: number }

/** Least squares for a shift, a turn and a zoom: the new place is (1 + a) x - b y + tx, b x + (1 + a) y + ty. */
function solve(list: Field[]): Movement {
  let [mx, my, mu, mv] = [0, 0, 0, 0]
  for (const f of list) {
    mx += f.x
    my += f.y
    mu += f.dx
    mv += f.dy
  }
  const n = list.length
  mx /= n
  my /= n
  mu /= n
  mv /= n
  let [a, b, r] = [0, 0, 0]
  for (const f of list) {
    const [x, y, u, v] = [f.x - mx, f.y - my, f.dx - mu, f.dy - mv]
    a += x * u + y * v
    b += x * v - y * u
    r += x * x + y * y
  }
  // With fields only in one spot a turn cannot be told from a shift.
  const spread = r / n > 0.004
  a = spread ? a / r : 0
  b = spread ? b / r : 0
  return { a, b, tx: mu - a * mx + b * my, ty: mv - b * mx - a * my }
}

/** Fields near the edges belong to the background, people and other subjects are mostly in the middle. */
const weight = (f: Field) => 0.35 + 2.6 * Math.max(Math.abs(f.x), Math.abs(f.y)) ** 1.5
const NEAR = 0.006

/**
 * The movement of the background, or null when no movement has enough fields behind it.
 * `last` is the movement of the frame before: the camera cannot change its speed at once, so close answers are preferred.
 */
export function fit(fields: Field[], last?: Movement | null): Movement | null {
  if (fields.length < 4) return null
  const weights = fields.map(weight)
  const total = weights.reduce((sum, w) => sum + w, 0)
  let start = { score: 0, support: 0, u: 0, v: 0 }
  for (const c of fields) {
    let support = 0
    for (let i = 0; i < fields.length; i++) {
      const distance = Math.hypot(fields[i].dx - c.dx, fields[i].dy - c.dy)
      if (distance < NEAR) support += weights[i] * (1 - 0.5 * (distance / NEAR))
    }
    const jump = last ? Math.hypot(c.dx - last.tx, c.dy - last.ty) : 0
    const score = support * (last ? 0.6 + 0.4 * Math.exp(-((jump / 0.012) ** 2)) : 1)
    if (score > start.score) start = { score, support, u: c.dx, v: c.dy }
  }
  // No agreement means a cut to another scene.
  if (start.support < total * 0.12) return null
  let best: Movement = { a: 0, b: 0, tx: start.u, ty: start.v }
  const error = (f: Field) => Math.hypot(best.a * f.x - best.b * f.y + best.tx - f.dx, best.b * f.x + best.a * f.y + best.ty - f.dy)
  for (const limit of [0.008, 0.004, 0.0022, 0.0018]) {
    const kept = fields.filter(f => error(f) < limit)
    // Near and far things move differently in a pan, so few fields may agree closely. The rougher answer is still good.
    if (kept.length < Math.max(8, fields.length * 0.15)) break
    const next = solve(kept)
    // A camera does not turn or zoom much between two frames: such an answer comes from fields that happen to agree.
    if (Math.abs(next.a) > 0.06 || Math.abs(next.b) > 0.06) break
    best = next
  }
  return best
}

/** The camera does not stop in a frame that could not be measured: a short gap goes on like the frames around it. */
export function bridge(steps: (number[] | null)[], longest: number) {
  const zero = [0, 0, 0, 0]
  const out: number[][] = []
  // The first frame has nothing to be compared with.
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]
    if (step || !i) {
      out.push(step ?? zero)
      continue
    }
    let end = i
    while (end < steps.length && !steps[end]) end++
    const before = i > 1 ? steps[i - 1] : null
    const after = steps[end] ?? null
    for (let k = i; k < end; k++) {
      const u = (k - i + 1) / (end - i + 1)
      const [a, b] = [before ?? after ?? zero, after ?? before ?? zero]
      out.push(end - i > longest ? zero : a.map((v, n) => v + (b[n] - v) * u))
    }
    i = end - 1
  }
  return out
}

const FIELD = /\(LM (-?\d+) (-?\d+) (\d+) (\d+) \d+ [\d.eE+-]+ [\d.eE+-]+\)/g

export async function findMotion(media: Media, input: string, output: string, onProgress: (v: number) => void) {
  const k = Math.min(1, LIMIT / Math.max(media.width, media.height))
  const width = Math.round((media.width * k) / 2) * 2
  const height = Math.round((media.height * k) / 2) * 2
  const fps = Math.min(60, media.fps || 30)
  const name = `${media.id}-motion.trf`
  const file = join(paths.temp, name)
  try {
    await ffmpeg(['-i', input, '-an', '-vf', `fps=${fps}:start_time=0,scale=${width}:${height},vidstabdetect=shakiness=6:accuracy=15:stepsize=4:mincontrast=0.2:fileformat=ascii:result=${name}`, '-f', 'null', '-'],
      { cwd: paths.temp, onTime: t => onProgress(Math.min(0.99, t / media.duration)) })
    const steps: (number[] | null)[] = []
    let last: Movement | null = null
    for (const line of (await readFile(file, 'utf8')).split('\n')) {
      if (!line.startsWith('Frame ')) continue
      // FFmpeg says where the field came from, so the movement has the opposite sign.
      const fields = Array.from(line.matchAll(FIELD), m => ({ dx: -Number(m[1]) / width, dy: -Number(m[2]) / width, x: Number(m[3]) / width - 0.5, y: (Number(m[4]) - height / 2) / width }))
      const found = fit(fields, last)
      last = found
      steps.push(found && [found.tx, found.ty, Math.atan2(found.b, 1 + found.a), Math.log(Math.hypot(1 + found.a, found.b))])
    }
    const path: number[] = []
    const now = [0, 0, 0, 0]
    for (const step of bridge(steps, fps / 2)) {
      for (let i = 0; i < 4; i++) now[i] += step[i]
      path.push(...now.map(v => Number(v.toFixed(6))))
    }
    const motion: Motion = { fps, ratio: height / width, path }
    await writeFile(output, JSON.stringify(motion))
  } finally {
    await rm(file, { force: true })
  }
}
