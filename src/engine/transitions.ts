// Joins the pictures of two clips during a transition.
import type { Direction, TransitionType } from '../../shared/types.ts'
import type { Ctx } from './compositor.ts'

/** Draws one of the two clips on the given canvas. */
type Draw = (ctx: Ctx) => void

const layers: Ctx[] = []
function layer(i: number, W: number, H: number): Ctx {
  const ctx = (layers[i] ??= document.createElement('canvas').getContext('2d')!)
  if (ctx.canvas.width !== W || ctx.canvas.height !== H) {
    ctx.canvas.width = W
    ctx.canvas.height = H
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.clearRect(0, 0, W, H)
  ctx.imageSmoothingQuality = 'high'
  return ctx
}

const smooth = (p: number) => p * p * (3 - 2 * p)
const WAY: Record<Direction, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }

export function drawTransition(ctx: Ctx, W: number, H: number, type: TransitionType, direction: Direction, progress: number, from: Draw, to: Draw) {
  const p = smooth(progress)
  const picture = (i: number, draw: Draw, scale = 1, blur = 0) => {
    const l = layer(i, W, H)
    l.setTransform(scale, 0, 0, scale, (W * (1 - scale)) / 2, (H * (1 - scale)) / 2)
    draw(l)
    if (blur < 0.3) return l
    const soft = layer(i + 2, W, H)
    soft.filter = `blur(${blur}px)`
    // Drawn a little larger, so that the soft border stays outside the frame.
    const margin = blur * 2.5
    soft.drawImage(l.canvas, -margin, (-margin * H) / W, W + margin * 2, H + (margin * 2 * H) / W)
    soft.filter = 'none'
    return soft
  }
  /** Weights add up to one, so the background does not shine through. */
  const mix = (a: Ctx, b: Ctx, share: number) => {
    a.setTransform(1, 0, 0, 1, 0, 0)
    a.globalCompositeOperation = 'destination-in'
    a.fillStyle = `rgba(0,0,0,${1 - share})`
    a.fillRect(0, 0, W, H)
    a.globalCompositeOperation = 'lighter'
    a.globalAlpha = share
    a.drawImage(b.canvas, 0, 0)
    ctx.drawImage(a.canvas, 0, 0)
  }
  /** Shows the second picture inside the region and the first one outside. */
  const reveal = (region: Path2D) => {
    const outside = new Path2D()
    outside.rect(0, 0, W, H)
    outside.addPath(region)
    for (const [i, draw, path] of [[0, from, outside], [1, to, region]] as const) {
      ctx.save()
      ctx.clip(path, 'evenodd')
      ctx.drawImage(picture(i, draw).canvas, 0, 0)
      ctx.restore()
    }
  }

  ctx.save()
  const [dx, dy] = WAY[direction]
  if (type === 'black' || type === 'white') {
    const l = picture(0, progress < 0.5 ? from : to)
    l.setTransform(1, 0, 0, 1, 0, 0)
    l.globalCompositeOperation = 'source-atop'
    l.fillStyle = type === 'black' ? '#000' : '#fff'
    l.globalAlpha = smooth(1 - Math.abs(progress * 2 - 1))
    l.fillRect(0, 0, W, H)
    ctx.drawImage(l.canvas, 0, 0)
  } else if (type === 'slide') {
    ctx.drawImage(picture(0, from).canvas, dx * p * W, dy * p * H)
    ctx.drawImage(picture(1, to).canvas, dx * (p - 1) * W, dy * (p - 1) * H)
  } else if (type === 'wipe') {
    const region = new Path2D()
    region.rect(dx < 0 ? W * (1 - p) : 0, dy < 0 ? H * (1 - p) : 0, dx ? W * p : W, dy ? H * p : H)
    reveal(region)
  } else if (type === 'circle') {
    const region = new Path2D()
    region.arc(W / 2, H / 2, (p * Math.hypot(W, H)) / 2, 0, Math.PI * 2)
    reveal(region)
  } else if (type === 'zoom') mix(picture(0, from, 1 + p * 0.9), picture(1, to, 0.55 + 0.45 * p), p)
  else if (type === 'blur') {
    const most = Math.min(W, H) * 0.035
    const [a, b] = [Math.min(1, p * 2), Math.min(1, (1 - p) * 2)]
    mix(picture(0, from, 1, a * most), picture(1, to, 1, b * most), smooth(Math.min(1, Math.max(0, progress * 2 - 0.5))))
  } else mix(picture(0, from), picture(1, to), p)
  ctx.restore()
}
