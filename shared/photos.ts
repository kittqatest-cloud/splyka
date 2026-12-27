// Puts a pile of photos on the timeline: one after another, on the beat of the music, with a slow movement of the camera.
import { snapToFrame, uid } from './timeline.ts'
import type { Key, MediaClip, Transition, TransitionType } from './types.ts'

export interface Photo {
  id: string
  width: number
  height: number
}
export interface ShowOptions {
  start: number
  fps: number
  /** Width of the frame divided by its height. */
  frame: number
  seconds: number
  /** Moments of the timeline on which a photo may change. */
  beats?: number[]
  motion: boolean
  transition: TransitionType | 'mix' | 'none'
}

/** When every photo begins, and at the end when the last one ends. */
export function showTimes(count: number, { start, fps, seconds, beats }: ShowOptions): number[] {
  const times = [start]
  for (let i = 0; i < count; i++) {
    const wanted = times[i] + seconds
    // The closest beat. Where the music has none left, photos change at the given pace.
    const near = beats?.filter(b => b > times[i] + seconds * 0.5).reduce<number | null>((best, b) => (best === null || Math.abs(b - wanted) < Math.abs(best - wanted) ? b : best), null)
    times.push(snapToFrame(near != null && Math.abs(near - wanted) < seconds * 0.5 ? near : wanted, fps))
  }
  return times
}

const MIX: TransitionType[] = ['dissolve', 'zoom', 'slide', 'blur', 'wipe', 'circle']
const SIDES = ['left', 'up', 'right', 'down'] as const

export function photoShow(photos: Photo[], options: ShowOptions): MediaClip[] {
  const times = showTimes(photos.length, options)
  const { frame, motion, transition } = options
  return photos.map((photo, i) => {
    const start = times[i]
    const duration = times[i + 1] - start
    const shape = photo.width / photo.height
    // A tall photo in a wide frame would lose the heads, so it is shown whole.
    const whole = Math.max(shape / frame, frame / shape) > 1.6
    const near = whole ? 1.05 : 1.13
    const line = (from: number, to: number): Key[] => [{ t: 0, v: from, ease: 'linear' }, { t: duration, v: to, ease: 'linear' }]
    const keys: MediaClip['keys'] = {}
    if (motion) {
      const kind = i % 4
      if (kind === 0) keys.scale = line(1, near)
      else if (kind === 2) keys.scale = line(near, 1)
      else {
        // Moves along the side where the photo sticks out of the frame, and stays inside its edges.
        keys.scale = line(near, near)
        const spare = whole ? 0.012 : (near - 1) / 2 * 0.9
        const side = kind === 1 ? 1 : -1
        keys[!whole && shape < frame ? 'y' : 'x'] = line(-spare * side, spare * side)
      }
    }
    const change: Transition | undefined = i && transition !== 'none' ? {
      type: transition === 'mix' ? MIX[(i - 1) % MIX.length] : transition,
      duration: Math.min(0.6, duration * 0.35), direction: SIDES[i % SIDES.length],
    } : undefined
    return {
      id: uid(), type: 'media', kind: 'image', mediaId: photo.id, start, duration, offset: 0, speed: 1, volume: 1, fit: whole ? 'contain' : 'cover', flipX: false,
      fadeIn: 0, fadeOut: 0, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, ...(motion ? { keys } : {}), ...(change ? { transition: change } : {}),
    }
  })
}
