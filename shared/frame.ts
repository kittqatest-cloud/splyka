// The path of a frame that keeps a person inside when a video is shown in another shape.
import type { Look, Tracking } from './types.ts'

/** Where the frame would like to be, as shares of the picture from its top left corner. */
export interface Spot {
  x: number
  y: number
}
/** Part of a picture that fits into a frame of another shape, along each side. */
export const seen = (aspect: number, frame: number) => ({ x: Math.min(1, frame / aspect), y: Math.min(1, aspect / frame) })

const middle = (list: number[]) => list.toSorted((a, b) => a - b)[list.length >> 1]

/** Turns single finds into a calm movement. `cuts` are the numbers of the finds where a new shot begins. */
export function steadyPath(found: (Spot | null)[], cuts: number[], part: { x: number; y: number }) {
  const spots = [...found]
  const boxes: number[] = []
  let lost = 0
  const limits = [0, ...cuts, spots.length]
  for (let k = 0; k + 1 < limits.length; k++) {
    const shot = spots.slice(limits[k], limits[k + 1])
    // A person seen for a blink is more likely a mistake.
    if (shot.filter(s => s !== null).length < shot.length * 0.25) shot.fill(null)
    const known = shot.filter(s => s !== null)
    lost += shot.length - known.length
    // The frame does not follow every nod: while the person stays about in place, it stands still.
    let at: Spot = known.length ? { x: middle(known.slice(0, 8).map(s => s.x)), y: middle(known.slice(0, 8).map(s => s.y)) } : { x: 0.5, y: 0.5 }
    const free = { x: 0.16 * part.x, y: 0.16 * part.y }
    shot.forEach((_, i) => {
      const near = shot.slice(Math.max(0, i - 2), i + 3).filter(s => s !== null)
      if (near.length) {
        const now = { x: middle(near.map(s => s.x)), y: middle(near.map(s => s.y)) }
        at = { x: Math.min(now.x + free.x, Math.max(now.x - free.x, at.x)), y: Math.min(now.y + free.y, Math.max(now.y - free.y, at.y)) }
      }
      boxes.push(...[at.x - 0.5, at.y - 0.5, part.x * 0.6, part.y * 0.8].map(v => Math.round(v * 1e4) / 1e4))
    })
  }
  return { boxes, lost }
}

/** The head matters more than the feet: the frame begins a little above it. */
export const headSpot = (x: number, top: number, part: { y: number }): Spot => ({ x, y: Math.min(1 - part.y / 2, Math.max(part.y / 2, top + part.y * 0.42)) })

/** The path for a file that has been watched for the automatic edit. */
export function pathOfLook(look: Look, id: string, aspect: number, frame: number): Tracking {
  const part = seen(aspect, frame)
  const cuts = look.shots.map(s => Math.ceil(s / look.step - 1e-6)).filter(i => i > 0 && i < look.people.length)
  const { boxes, lost } = steadyPath(look.people.map((share, i) => (share > 0 ? headSpot(look.x[i], look.y[i], part) : null)), cuts, part)
  return { id, from: 0, step: look.step, boxes, aspect, lost: lost * look.step, ...(look.shots.length ? { shots: look.shots } : {}) }
}
