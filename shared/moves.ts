// The tricks of the lively style: ways to show one picture, and set pieces made of several.
import { FPS, newClip } from './auto.ts'
import { clamp, snapToFrame } from './timeline.ts'
import type { Clip, Crop, Grade, Key, Look, Media, MediaClip } from './types.ts'

export interface Shown {
  file: Media
  look: Look
}
export interface Slot {
  from: number
  to: number
  /** Seconds between two beats. */
  step: number
  /** Beats inside the slot, from its beginning. */
  hits: number[]
}

export const GRADE: Grade = { exposure: 0, contrast: 0.12, highlights: 0, shadows: 0.08, saturation: 0.16, temperature: 0, tint: 0, fade: 0, split: 0, sharpen: 0.1, vignette: 0 }
/** Dark pictures get more light, otherwise they look like a gap in the video. */
export function bright(light: number): Grade {
  const dark = clamp((0.3 - light) * 1.6, 0, 0.42)
  return { ...GRADE, exposure: dark, shadows: GRADE.shadows + dark * 0.6 }
}
const grey = (grade: Grade): Grade => ({ ...grade, saturation: -1, contrast: 0.35 })

export const shapeOf = (file: Media) => file.width / file.height
/** The face, or a little above the middle when nobody is there. Shares of the picture from its top left corner. */
const faceOf = ({ look }: Shown): [number, number] => (look.people[0] > 0.02 ? [look.x[0], clamp(look.y[0] + 0.09, 0.1, 0.9)] : [0.5, 0.46])
/** The closest view that still looks sharp. */
const nearest = ({ file }: Shown, frame: number) => clamp(Math.min(file.width / Math.max(1, shapeOf(file) / frame), file.height) / 1500, 1.15, 1.6)

/** Keys along a curve from one value to another. */
const along = (from: number, to: number, duration: number, bend: (k: number) => number): Key[] =>
  [0, 0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 1].map(k => ({ t: k * duration, v: from + (to - from) * bend(k), ease: 'linear' }))
const slowing = (k: number) => 1 - (1 - k) ** 3
const gathering = (k: number) => k ** 3
const even = (k: number) => k * k * (3 - 2 * k)

/** Size along a shot: arrives with a punch, then drifts, and jumps a little on every beat inside. */
export function punches(duration: number, from: number, size: number, to: number, hits: number[]): Key[] {
  const arrive = Math.min(0.2, duration * 0.5)
  const calm = (t: number) => (t < arrive ? from + (size - from) * slowing(t / arrive) : size + ((to - size) * (t - arrive)) / Math.max(0.01, duration - arrive))
  const inside = hits.filter(h => h > arrive + 0.05 && h < duration - 0.12)
  const extra = (t: number) => Math.max(0, ...inside.map(h => (t >= h - 1e-6 && t < h + 0.2 ? 0.11 * (1 - (t - h) / 0.2) ** 2 : 0)))
  const times = [0, 0.25, 0.5, 0.75, 1].map(k => k * arrive)
  for (const h of inside) times.push(h - 1 / FPS, h, h + 0.05, h + 0.1, h + 0.2)
  times.push(duration)
  return [...new Set(times.map(t => Math.round(clamp(t, 0, duration) * 1000) / 1000))].sort((a, b) => a - b).map(t => ({ t, v: calm(t) * (1 + extra(t)), ease: 'linear' }))
}

/** Offsets that bring a point of the picture to the middle of the frame and leave no empty edge, not even when the picture is turned by some degrees. */
function aim(file: Media, frame: number, scale: number, x: number, y: number, degrees = 0) {
  const shape = shapeOf(file)
  const [w, h] = [Math.max(1, shape / frame) * scale, Math.max(1, frame / shape) * scale]
  const lean = Math.sin((degrees * Math.PI) / 180)
  const [dx, dy] = [Math.max(0, w - 1 - lean / frame) / 2, Math.max(0, h - 1 - lean * frame) / 2]
  return { x: clamp((0.5 - x) * w, -dx, dx), y: clamp((0.5 - y) * h, -dy, dy) }
}

export type View = 'punch' | 'push' | 'pull' | 'near' | 'lean' | 'spin' | 'snap' | 'rise' | 'pass' | 'float' | 'quake' | 'tape'
export const VIEWS: View[] = ['punch', 'push', 'pull', 'near', 'lean', 'spin', 'snap', 'rise', 'pass', 'float', 'quake', 'tape']
/** Views that need time to be understood. */
const SLOW: View[] = ['snap', 'rise', 'pass', 'float', 'pull']
/** Views with a movement or an effect of their own at the beginning, which a transition would hide. */
export const BUSY: View[] = ['spin', 'lean', 'quake', 'tape', 'snap']
export function suits(view: View, { file }: Shown, frame: number, beats: number) {
  if (SLOW.includes(view) && beats < 1.5) return false
  return view !== 'pass' || shapeOf(file) > frame * 1.25
}

export function photoShot(item: Shown, frame: number, { from, to, hits, step }: Slot, view: View, random: () => number): MediaClip {
  const { file, look } = item
  const duration = to - from
  const [x, y] = faceOf(item)
  const near = nearest(item, frame)
  const side = random() < 0.5 ? 1 : -1
  const make = (scale: Key[], extra: Partial<MediaClip> = {}, degrees = 0, close = false): MediaClip => {
    const place = aim(file, frame, Math.max(1, Math.min(...scale.map(k => k.v))), x, close ? y : y + 0.06, degrees)
    return newClip(file.id, 'image', from, duration, { color: bright(look.light[0]), ...extra, transform: { x: place.x, y: place.y, scale: 1, rotation: 0, opacity: 1 }, keys: { scale, ...extra.keys } })
  }
  switch (view) {
    case 'punch': return make(punches(duration, 1.45, 1.04, 1.16, hits))
    // Waits, then dives into the next cut.
    case 'push': return make(along(1.02, 1.6, duration, gathering))
    case 'pull': return make(along(near * 1.12, 1.02, duration, even), {}, 0, true)
    case 'near': return make(punches(duration, near, near, near * 1.08, hits), {}, 0, true)
    case 'lean': return make(along(1.25, 1.36, duration, k => k), { keys: { rotation: along(6 * side, -3 * side, duration, slowing) } }, 6)
    case 'spin': {
      const turn = Math.min(0.34, duration * 0.7)
      return make([...along(2.3, 1.16, turn, slowing), { t: duration, v: 1.22, ease: 'linear' }], { keys: { rotation: along(28 * side, 0, turn, slowing) } }, 4)
    }
    // Three sizes with hard steps on the half beats.
    case 'snap': return make([1.02, 1.28, near * 1.12].map((v, i) => ({ t: (i * step) / 2, v, ease: 'hold' as const })), {}, 0, true)
    case 'rise': {
      const size = 1.24
      const reach = ((Math.max(1, frame / shapeOf(file)) * size - 1) / 2) * 0.94
      return make([{ t: 0, v: size, ease: 'linear' }], { keys: { y: along(-reach * side, reach * side, duration, slowing) } })
    }
    // Along the whole wide picture, so that nobody is left out.
    case 'pass': {
      const size = 1.06
      const reach = (((shapeOf(file) / frame) * size - 1) / 2) * 0.92
      return make([{ t: 0, v: size, ease: 'linear' }], { keys: { x: along(reach * side, -reach * side, duration, even) } })
    }
    case 'float': return make(side > 0 ? along(1.02, 1.14, duration, k => k) : along(1.16, 1.03, duration, k => k))
    case 'quake': return make(along(1.1, 1.2, duration, k => k), { effect: { kind: 'shake', amount: 0.7 } })
    case 'tape': return make(along(1.05, 1.1, duration, k => k), { effect: { kind: 'vhs', amount: 0.75 } })
  }
}

export type Piece = 'flicker' | 'mono' | 'ladder' | 'rows' | 'halves' | 'slices' | 'cards' | 'grid' | 'drop'
/** How long a set piece takes and how many different photos it needs. */
export const PIECES: Record<Piece, { beats: number; photos: number }> = {
  flicker: { beats: 2, photos: 4 }, mono: { beats: 2, photos: 4 }, ladder: { beats: 2, photos: 1 }, rows: { beats: 3, photos: 4 }, halves: { beats: 2, photos: 2 },
  slices: { beats: 3, photos: 1 }, cards: { beats: 3, photos: 5 }, grid: { beats: 3, photos: 5 }, drop: { beats: 2, photos: 1 },
}

interface Rect {
  /** Centre as an offset from the centre of the frame, width and height, all in shares of the frame. */
  x: number
  y: number
  width: number
  height: number
}
/** The part of a photo that fills a rectangle, with the face in it. */
function fill(item: Shown, frame: number, { width, height }: Rect): Crop {
  const target = (width * frame) / height
  const shape = shapeOf(item.file)
  const [x, y] = faceOf(item)
  if (shape > target) {
    const left = clamp(x - target / shape / 2, 0, 1 - target / shape)
    return { left, right: 1 - target / shape - left, top: 0, bottom: 0 }
  }
  const seen = shape / target
  const top = clamp(y - seen * 0.42, 0, 1 - seen)
  return { left: 0, right: 0, top, bottom: 1 - seen - top }
}
/** One picture among several in the frame. */
function tile(item: Shown, frame: number, rect: Rect, start: number, duration: number, extra: Partial<MediaClip> & { size?: (size: number) => Key[] } = {}): MediaClip {
  const { size, ...rest } = extra
  const whole = ((rect.width * frame) / rect.height > frame ? rect.width : rect.height) * (rect.width * rect.height > 0.95 ? 1 : 0.99)
  return newClip(item.file.id, 'image', start, duration, {
    fit: 'contain', crop: fill(item, frame, rect), color: bright(item.look.light[0]), ...rest,
    transform: { x: rect.x, y: rect.y, scale: whole, rotation: rest.transform?.rotation ?? 0, opacity: 1 }, keys: { ...(size ? { scale: size(whole) } : {}), ...rest.keys },
  })
}

/** Clips of a set piece. `main` follows one after another without gaps, `over` lies on top, the later the higher. */
export function setPiece(piece: Piece, items: Shown[], frame: number, { from, to, hits, step }: Slot, random: () => number): { main: MediaClip[]; over: Clip[] } {
  const at = (beat: number) => Math.min(to, snapToFrame(from + (Number.isInteger(beat) && hits[beat] !== undefined ? hits[beat] : beat * step), FPS))
  const side = random() < 0.5 ? 1 : -1
  const full = (item: Shown, start: number, end: number, scale: number[], extra: Partial<MediaClip> = {}) => {
    const [x, y] = faceOf(item)
    const place = aim(item.file, frame, Math.max(1, Math.min(...scale)), x, y)
    return newClip(item.file.id, 'image', start, end - start, { color: bright(item.look.light[0]), ...extra, transform: { ...place, scale: 1, rotation: 0, opacity: 1 }, keys: { scale: scale.length > 2 ? punches(end - start, scale[0], scale[1], scale[2], []) : along(scale[0], scale[1], end - start, k => k), ...extra.keys } })
  }
  const behind = (item: Shown, end = to) => full(item, from, end, [1.1, 1.2], { effect: { kind: 'blur', amount: 0.7 }, color: { ...GRADE, exposure: -0.35 } })
  const [first] = items
  switch (piece) {
    case 'flicker': return { main: [0, 1, 2, 3].map(k => full(items[k], at(k / 2), at((k + 1) / 2), k % 2 ? [1.5, 1.4] : [1.18, 1.08], { effect: { kind: 'split', amount: 0.45 } })), over: [] }
    case 'mono': return { main: [0, 1, 2, 3].map(k => full(items[k], at(k / 2), at((k + 1) / 2), [1.06, 1.14], k % 2 ? {} : { color: grey(bright(items[k].look.light[0])) })), over: [] }
    // One picture closer and closer, and suddenly whole again.
    case 'ladder': return { main: [1.02, 1.3, nearest(first, frame) * 1.15, 1.02].map((v, k) => full(first, at(k / 2), at((k + 1) / 2), [v, v * 1.04])), over: [] }
    // Without colour until the beat.
    case 'drop': return { main: [
      full(first, at(0), at(1), [1.02, 1.1], { color: grey(bright(first.look.light[0])) }),
      full(first, at(1), to, [1.4, 1.1, 1.18], { transition: { type: 'white', duration: 0.12, direction: 'up' } }),
    ], over: [] }
    case 'rows': {
      const count = frame > 1.2 || frame < 0.7 ? 3 : 2
      return { main: [behind(first)], over: Array.from({ length: count }, (_, k) => {
        const place = (k + 0.5) / count - 0.5
        const fly = along(1.08 * (k % 2 ? side : -side), 0, 0.24, slowing)
        return tile(items[k + 1], frame, frame < 1.2 ? { x: 0, y: place, width: 1, height: 1 / count } : { x: place, y: 0, width: 1 / count, height: 1 }, at(k / 2), to - at(k / 2), { keys: { [frame < 1.2 ? 'x' : 'y']: fly } })
      }) }
    }
    case 'halves': {
      const wide = frame > 1.2
      return { main: [behind(first)], over: [0, 1].map(k => tile(items[k], frame, wide ? { x: k / 2 - 0.25, y: 0, width: 0.5, height: 1 } : { x: 0, y: k / 2 - 0.25, width: 1, height: 0.5 }, from, to - from,
        { keys: { [wide ? 'x' : 'y']: along(k ? 0.8 : -0.8, k / 2 - 0.25, 0.26, slowing) }, size: v => [{ t: 0, v, ease: 'linear' }] })) }
    }
    // The picture comes together from three slices and jumps out whole.
    case 'slices': {
      const count = 3
      const whole = fill(first, frame, { x: 0, y: 0, width: 1, height: 1 })
      const width = (1 - whole.left - whole.right) / count
      const middle = at(1.5)
      return { main: [behind(first, middle), full(first, middle, to, [1.3, 1.04, 1.14])], over: Array.from({ length: count }, (_, k) => {
        const x = (k + 0.5) / count - 0.5
        return { ...tile(first, frame, { x, y: 0, width: 1 / count, height: 1 }, at(k / 2), middle - at(k / 2), { keys: { y: along(1.05 * (k % 2 ? side : -side), 0, 0.2, slowing) } }), crop: { ...whole, left: whole.left + width * k, right: whole.right + width * (count - 1 - k) } }
      }) }
    }
    // Photos thrown on a table one over another.
    case 'cards': {
      const width = frame < 1 ? 0.76 : (0.8 * 0.75) / frame
      const height = Math.min(0.86, (width * frame) / 0.75)
      return { main: [behind(first)], over: [0, 1, 2, 3].map(k => tile(items[k + 1], frame, { x: (random() - 0.5) * 0.14, y: (random() - 0.5) * 0.16, width, height }, at(k / 2), to - at(k / 2), {
        transform: { x: 0, y: 0, scale: 1, rotation: (k % 2 ? 1 : -1) * (3 + random() * 7), opacity: 1 },
        size: v => [...along(v * 1.8, v, 0.18, slowing), { t: to - at(k / 2), v: v * 1.03, ease: 'linear' }], keys: { opacity: along(0, 1, 0.08, k => k) },
      })) }
    }
    case 'grid': {
      const places = side > 0 ? [0, 1, 3, 2] : [3, 2, 0, 1]
      return { main: [behind(first)], over: places.map((p, k) => tile(items[k + 1], frame, { x: (p % 2) / 2 - 0.25, y: Math.floor(p / 2) / 2 - 0.25, width: 0.5, height: 0.5 }, at(k / 2), to - at(k / 2), {
        size: v => [{ t: 0, v: v * 0.05, ease: 'linear' }, { t: 0.1, v: v * 1.12, ease: 'smooth' }, { t: 0.18, v, ease: 'linear' }],
      })) }
    }
  }
}
