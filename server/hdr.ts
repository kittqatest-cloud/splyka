// Turns HDR video (iPhones record it by default) into ordinary colours. The whole conversion is one 3D table, so FFmpeg applies it fast.

const HDR: Record<string, 'hlg' | 'pq'> = { 'arib-std-b67': 'hlg', smpte2084: 'pq' }
export const hdrKind = (transfer?: string) => HDR[transfer ?? '']

/** Brightness of white paper in HDR, in nits. In the result it is almost white. */
const WHITE = 203
type Three = [number, number, number]

const fromHlg = (e: number) => (e <= 0.5 ? (e * e) / 3 : (Math.exp((e - 0.55991073) / 0.17883277) + 0.28466892) / 12)
function fromPq(e: number) {
  const p = e ** (1 / 78.84375)
  return 10000 * (Math.max(p - 0.8359375, 0) / (18.8515625 - 18.6875 * p)) ** (1 / 0.1593017578125)
}

/** Light on the screen, where 1 is white paper. */
function light(rgb: Three, kind: 'hlg' | 'pq'): Three {
  if (kind === 'pq') return rgb.map(v => fromPq(v) / WHITE) as Three
  const scene = rgb.map(fromHlg)
  const y = 0.2627 * scene[0] + 0.678 * scene[1] + 0.0593 * scene[2]
  return scene.map(v => (1000 / WHITE) * v * Math.max(y, 1e-6) ** 0.2) as Three
}

/** Below the knee nothing changes, brighter light is squeezed into what is left up to white. */
const KNEE = 0.7
const squeeze = (v: number) => (v <= KNEE ? v : KNEE + (1 - KNEE) * (1 - Math.exp((KNEE - v) / (1 - KNEE))))

export function toSdr(rgb: Three, kind: 'hlg' | 'pq'): Three {
  const [r, g, b] = light(rgb, kind)
  const narrow = [1.6605 * r - 0.5876 * g - 0.0728 * b, -0.1246 * r + 1.1329 * g - 0.0083 * b, -0.0182 * r - 0.1006 * g + 1.1187 * b].map(v => Math.max(0, v))
  const top = Math.max(...narrow)
  // One factor for the three colours keeps the hue. Very bright light slowly loses its colour, as on film.
  const k = top > KNEE ? squeeze(top) / top : 1
  const pale = Math.min(1, Math.max(0, top - 1) / 6)
  return narrow.map(v => Math.min(1, v * k + (squeeze(top) - v * k) * pale) ** (1 / 2.4)) as Three
}

/** The table in the .cube format: red changes first. */
export function hdrTable(kind: 'hlg' | 'pq', size = 65) {
  const lines = [`LUT_3D_SIZE ${size}`]
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++)
    lines.push(toSdr([r / (size - 1), g / (size - 1), b / (size - 1)], kind).map(v => v.toFixed(5)).join(' '))
  return lines.join('\n') + '\n'
}
