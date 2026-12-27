// Masks between the frames that the network has seen: they are moved along with the picture and fitted to its edges.

/** Brightness of a picture reduced to a square, with two smaller copies for a fast search. */
export interface Small {
  side: number
  levels: Float32Array[]
}
export function small(gray: Uint8Array, side: number): Small {
  const levels = [Float32Array.from(gray)]
  for (let s = side; levels.length < 3; s >>= 1) {
    const from = levels.at(-1)!
    const half = s >> 1
    const to = new Float32Array(half * half)
    for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
      const i = y * 2 * s + x * 2
      to[y * half + x] = (from[i] + from[i + 1] + from[i + s] + from[i + s + 1]) / 4
    }
    levels.push(to)
  }
  return { side, levels }
}

const BLOCK = 8
/** For every block of `to`: where the same piece is in `from`. Two numbers per block, in pixels. */
export function motionBetween(to: Small, from: Small): Float32Array {
  let field = new Float32Array(0)
  let cells = 0
  for (let level = 2; level >= 0; level--) {
    const side = to.side >> level
    const [a, b] = [to.levels[level], from.levels[level]]
    const count = Math.ceil(side / BLOCK)
    const next = new Float32Array(count * count * 2)
    const reach = level === 2 ? 5 : 2
    for (let by = 0; by < count; by++) for (let bx = 0; bx < count; bx++) {
      const old = cells ? (Math.min(cells - 1, by >> 1) * cells + Math.min(cells - 1, bx >> 1)) * 2 : -1
      const [gx, gy] = old < 0 ? [0, 0] : [Math.round(field[old] * 2), Math.round(field[old + 1] * 2)]
      let best = Infinity
      // The window is wider than the block, so flat places take the motion of what is around them.
      const x0 = Math.max(0, bx * BLOCK - 4)
      const y0 = Math.max(0, by * BLOCK - 4)
      const x1 = Math.min(side, bx * BLOCK + BLOCK + 4)
      const y1 = Math.min(side, by * BLOCK + BLOCK + 4)
      for (let dy = gy - reach; dy <= gy + reach; dy++) for (let dx = gx - reach; dx <= gx + reach; dx++) {
        // Of equal matches the one with less motion wins.
        let cost = (Math.abs(dx - gx) + Math.abs(dy - gy)) * 14 + (Math.abs(dx) + Math.abs(dy)) * 2
        for (let y = y0; y < y1 && cost < best; y += 2) {
          const sy = Math.min(side - 1, Math.max(0, y + dy)) * side
          for (let x = x0; x < x1; x += 2) cost += Math.abs(a[y * side + x] - b[sy + Math.min(side - 1, Math.max(0, x + dx))])
        }
        if (cost < best) {
          best = cost
          next[(by * count + bx) * 2] = dx
          next[(by * count + bx) * 2 + 1] = dy
        }
      }
    }
    field = calm(next, count)
    cells = count
  }
  return field
}

/** The middle one of nine neighbours: a block that went astray follows the others. */
function calm(field: Float32Array, count: number) {
  const out = new Float32Array(field.length)
  const near: number[] = []
  for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) for (let k = 0; k < 2; k++) {
    near.length = 0
    for (let j = Math.max(0, y - 1); j <= Math.min(count - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(count - 1, x + 1); i++) near.push(field[(j * count + i) * 2 + k])
    near.sort((p, q) => p - q)
    out[(y * count + x) * 2 + k] = near[near.length >> 1]
  }
  return out
}

/** Reads a square map at a point between its cells. */
function read(map: ArrayLike<number>, side: number, x: number, y: number) {
  const px = Math.min(side - 1, Math.max(0, x))
  const py = Math.min(side - 1, Math.max(0, y))
  const x0 = Math.floor(px)
  const y0 = Math.floor(py)
  const x1 = Math.min(side - 1, x0 + 1)
  const y1 = Math.min(side - 1, y0 + 1)
  const [u, v] = [px - x0, py - y0]
  return (map[y0 * side + x0] * (1 - u) + map[y0 * side + x1] * u) * (1 - v) + (map[y1 * side + x0] * (1 - u) + map[y1 * side + x1] * u) * v
}

/** The mask of another frame, moved to where the picture is now. */
export function moved(mask: ArrayLike<number>, field: Float32Array, side: number): Float32Array {
  const count = Math.ceil(side / BLOCK)
  const [dx, dy] = [0, 1].map(k => Float32Array.from({ length: count * count }, (_, i) => field[i * 2 + k]))
  const out = new Float32Array(side * side)
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const [bx, by] = [(x + 0.5) / BLOCK - 0.5, (y + 0.5) / BLOCK - 0.5]
    out[y * side + x] = read(mask, side, x + read(dx, count, bx, by), y + read(dy, count, bx, by))
  }
  return out
}

/** The mask of a frame between two known ones. Each place trusts the neighbour that looks the same there: a leg that has moved on is not left behind. */
export function between(now: Small, near: { mask: Float32Array; view: Small; weight: number }[]): Float32Array {
  const { side } = now
  const parts = near.map(({ mask, view, weight }) => {
    const field = motionBetween(now, view)
    const there = moved(view.levels[0], field, side)
    const apart = mean(there.map((v, i) => Math.abs(v - now.levels[0][i])), side, side, 1)
    return { mask: moved(mask, field, side), apart, weight }
  })
  const out = new Float32Array(side * side)
  for (let i = 0; i < out.length; i++) {
    let sum = 0
    let total = 0
    let least = Infinity
    for (const { mask, apart, weight } of parts) {
      const trust = (weight + 0.05) * Math.exp(-((apart[i] / 14) ** 2)) + 1e-4
      sum += mask[i] * trust
      total += trust
      least = Math.min(least, apart[i])
    }
    // Nothing alike in either neighbour: more likely the background that has just come into view.
    // Deep inside the object it is only a glint on a collar or a button.
    const inside = Math.min(...parts.map(p => p.mask[i])) > 4
    out[i] = sum / total - (inside ? 0 : Math.max(0, least - 16) * 0.35)
  }
  return out
}

/** Mean over a square window, in time that does not depend on its size. */
function mean(data: Float32Array, w: number, h: number, r: number) {
  const across = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    let sum = 0
    const row = y * w
    for (let x = -r; x < w; x++) {
      if (x + r < w) sum += data[row + x + r]
      if (x - r - 1 >= 0) sum -= data[row + x - r - 1]
      if (x >= 0) across[row + x] = sum / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1)
    }
  }
  const out = new Float32Array(w * h)
  const sums = new Float32Array(w)
  for (let y = -r; y < h; y++) {
    if (y + r < h) for (let x = 0; x < w; x++) sums[x] += across[(y + r) * w + x]
    if (y - r - 1 >= 0) for (let x = 0; x < w; x++) sums[x] -= across[(y - r - 1) * w + x]
    if (y < 0) continue
    const n = Math.min(h - 1, y + r) - Math.max(0, y - r) + 1
    for (let x = 0; x < w; x++) out[y * w + x] = sums[x] / n
  }
  return out
}

/** Enlarges a rough mask to the size of the picture and draws its border along the edges of the picture (guided filter). */
export function fitToEdges(logits: Float32Array, side: number, gray: Uint8Array, w: number, h: number): Buffer {
  const n = w * h
  const p = new Float32Array(n)
  const g = new Float32Array(n)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    p[i] = 1 / (1 + Math.exp(-1.6 * read(logits, side, ((x + 0.5) * side) / w - 0.5, ((y + 0.5) * side) / h - 0.5)))
    g[i] = gray[i] / 255
  }
  const r = Math.max(2, Math.round(Math.max(w, h) / 200))
  const [mp, mg] = [mean(p, w, h, r), mean(g, w, h, r)]
  const both = new Float32Array(n)
  const square = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    both[i] = p[i] * g[i]
    square[i] = g[i] * g[i]
  }
  const [mb, ms] = [mean(both, w, h, r), mean(square, w, h, r)]
  const slope = new Float32Array(n)
  const base = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    slope[i] = (mb[i] - mp[i] * mg[i]) / (ms[i] - mg[i] * mg[i] + 0.0006)
    base[i] = mp[i] - slope[i] * mg[i]
  }
  const [a, b] = [mean(slope, w, h, r), mean(base, w, h, r)]
  const out = Buffer.allocUnsafe(n)
  for (let i = 0; i < n; i++) out[i] = Math.max(0, Math.min(255, (((mp[i] < 0.01 ? 0 : mp[i] > 0.99 ? 1 : a[i] * g[i] + b[i]) - 0.12) / 0.76) * 255 + 0.5))
  return out
}
