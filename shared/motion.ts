// Steady picture: takes the shaky camera path and tells how to move every frame so that the path becomes smooth.
import type { Motion } from './types.ts'

/** Applied around the centre of the picture. x and y are in picture widths, the turn is in radians. */
export interface Fix {
  x: number
  y: number
  angle: number
  scale: number
}

/** A larger zoom would cost too much sharpness. Where it is not enough, the frame is moved less. */
export const MAX_ZOOM = 1.35

const gaussian = (sigma: number) => {
  const r = Math.max(1, Math.ceil(sigma * 3))
  const w = Array.from({ length: r + 1 }, (_, i) => Math.exp(-(i * i) / (2 * sigma * sigma)))
  const sum = w[0] + 2 * w.slice(1).reduce((a, b) => a + b, 0)
  return w.map(v => v / sum)
}

/** Smooths a list. Beyond the ends the line goes on in the same direction, so a pan does not slow down there. */
function smooth(list: Float64Array, sigma: number, mirror = false) {
  const w = gaussian(sigma)
  const n = list.length
  const at = (i: number) => {
    if (i >= 0 && i < n) return list[i]
    const end = i < 0 ? 0 : n - 1
    const inside = list[Math.min(n - 1, Math.max(0, 2 * end - i))]
    return mirror ? inside : 2 * list[end] - inside
  }
  return Float64Array.from(list, (v, i) => {
    let sum = v * w[0]
    for (let k = 1; k < w.length; k++) sum += w[k] * (at(i - k) + at(i + k))
    return sum
  })
}

/** Smallest zoom at which the moved picture still covers the frame. */
export function zoomFor(x: number, y: number, angle: number, scale: number, ratio: number) {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const inside = (px: number, py: number) => [c * px + s * py, c * py - s * px]
  const [dx, dy] = inside(x, y)
  let inverse = Infinity
  for (const [cx, cy] of [[0.5, ratio / 2], [-0.5, ratio / 2], [0.5, -ratio / 2], [-0.5, -ratio / 2]]) {
    const [qx, qy] = inside(cx, cy)
    for (const [q, d, limit] of [[qx, dx, 0.5 * scale], [-qx, -dx, 0.5 * scale], [qy, dy, (ratio / 2) * scale], [-qy, -dy, (ratio / 2) * scale]])
      if (q > 0) inverse = Math.min(inverse, (limit + d) / q)
  }
  return inverse > 0 ? 1 / inverse : Infinity
}

/** Correction for every frame. */
export function steady(motion: Motion, strength: number): Fix[] {
  const n = motion.path.length / 4
  if (!n) return []
  const sigma = (0.1 + 1.3 * strength) * motion.fps
  const moves = [0, 1, 2, 3].map(part => {
    const list = Float64Array.from({ length: n }, (_, i) => motion.path[i * 4 + part])
    return smooth(list, sigma).map((v, i) => v - list[i])
  })
  const zoom = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const need = (k: number) => zoomFor(moves[0][i] * k, moves[1][i] * k, moves[2][i] * k, Math.exp(moves[3][i] * k), motion.ratio)
    zoom[i] = Math.max(1, need(1))
    if (zoom[i] <= MAX_ZOOM) continue
    let [low, high] = [0, 1]
    for (let step = 0; step < 12; step++) {
      const middle = (low + high) / 2
      if (need(middle) <= MAX_ZOOM) low = middle
      else high = middle
    }
    for (const move of moves) move[i] *= low
    zoom[i] = Math.max(1, need(1))
  }
  // The zoom follows the highest need around each frame, so it is always enough and never jumps.
  const around = Math.round(motion.fps * 1.5)
  const highest = new Float64Array(n)
  const queue: number[] = []
  let head = 0
  for (let i = 0; i < n + around; i++) {
    if (i < n) {
      while (queue.length > head && zoom[queue[queue.length - 1]] <= zoom[i]) queue.pop()
      queue.push(i)
    }
    if (i < around) continue
    while (queue[head] < i - 2 * around) head++
    highest[i - around] = zoom[queue[head]]
  }
  const even = smooth(highest, around / 3, true)
  return Array.from(even, (zoom, i) => ({ x: moves[0][i] * zoom, y: moves[1][i] * zoom, angle: moves[2][i], scale: zoom * Math.exp(moves[3][i]) }))
}

/** Correction of the frame shown at a moment of the file. */
export const fixAt = (fixes: Fix[], fps: number, s: number): Fix | null => fixes[Math.min(fixes.length - 1, Math.max(0, Math.round(s * fps)))] ?? null

/** Moves a point of the picture (shares, centre 0) the way the correction moves it. `aspect` is width / height. */
export function applyFix(fix: Fix, x: number, y: number, aspect: number): [number, number] {
  const c = Math.cos(fix.angle) * fix.scale
  const s = Math.sin(fix.angle) * fix.scale
  const v = y / aspect
  return [c * x - s * v + fix.x, (s * x + c * v + fix.y) * aspect]
}
export function undoFix(fix: Fix, x: number, y: number, aspect: number): [number, number] {
  const c = Math.cos(fix.angle) / fix.scale
  const s = Math.sin(fix.angle) / fix.scale
  const u = x - fix.x
  const v = y / aspect - fix.y
  return [c * u + s * v, (c * v - s * u) * aspect]
}
