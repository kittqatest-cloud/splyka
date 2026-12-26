// Works out which frames a slowed clip is missing. Pure maths, used by the editor and the tests.
import { clamp, sourceEnd, speedAt } from './timeline.ts'
import type { MediaClip } from './types.ts'

/** More frames than this per second of the file would only make the preview heavy. */
export const MAX_FPS = 240
/** Spare around the visible part, so that the clip can be trimmed a bit while the copy is being made. */
export const SPARE = 0.3

export interface SmoothPlan {
  /** Part of the file that is copied. */
  from: number
  to: number
  /** Frames per second of the copy. */
  fps: number
  /** Parts of the file, in file seconds, where new frames are drawn. Elsewhere the old ones are enough. */
  slow: [number, number][]
  /** How many frames have to be drawn. */
  frames: number
}

const slowestOf = (clip: MediaClip) => {
  const end = sourceEnd(clip)
  return Math.min(...[clip.offset, end, ...(clip.curve ?? []).map(p => p.s).filter(s => s > clip.offset && s < end)].map(s => speedAt(clip, s)))
}

/** Frames per second worth keeping when the clip is enlarged. */
export const enlargedFps = (clip: MediaClip, projectFps: number) => (clip.kind === 'video' ? clamp(projectFps / slowestOf(clip), 60, MAX_FPS) : 60)

/** Null when the file has enough frames for every moment of the clip. */
export function smoothPlan(clip: MediaClip, file: { fps: number; duration: number }, projectFps: number): SmoothPlan | null {
  if (clip.kind !== 'video' || !(file.fps > 0)) return null
  const end = sourceEnd(clip)
  const enough = (projectFps / file.fps) * 0.95
  const slowest = slowestOf(clip)
  if (slowest >= enough) return null
  // The copy starts on a frame of the file, otherwise every old frame would move a little.
  const from = Math.floor(Math.max(0, clip.offset - SPARE) * file.fps + 1e-6) / file.fps
  const to = Math.min(file.duration, end + SPARE)
  const fps = Math.max(file.fps, Math.min(MAX_FPS, projectFps / slowest))

  const slow: [number, number][] = []
  const steps = clip.curve ? 400 : 1
  for (let i = 0; i < steps; i++) {
    const a = from + ((to - from) * i) / steps
    const b = from + ((to - from) * (i + 1)) / steps
    if (speedAt(clip, clamp((a + b) / 2, clip.offset, end)) >= enough) continue
    const last = slow.at(-1)
    if (last && Math.abs(last[1] - a) < 1e-9) last[1] = b
    else slow.push([a, b])
  }
  const length = slow.reduce((sum, [a, b]) => sum + b - a, 0)
  // An old frame that falls on a new moment is used as it is.
  const kept = Math.abs(fps / file.fps - Math.round(fps / file.fps)) < 1e-3 ? file.fps : 0
  return { from, to, fps, slow, frames: Math.round(length * (fps - kept)) }
}
