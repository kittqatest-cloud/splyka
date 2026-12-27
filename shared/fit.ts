import { cutRanges, type Range } from './speech.ts'
import { projectDuration, sortClips } from './timeline.ts'
import type { MediaClip, Project, Track } from './types.ts'

/** A shorter piece is a flash, not a shot. */
const SHORTEST = 0.5
/** Mean loudness of a clip between two moments of the timeline. */
export type Loudness = (clip: MediaClip, from: number, to: number) => number

/** The track the video is built on: the one with the most picture. */
export const mainTrack = (p: Project): Track | undefined =>
  p.tracks.filter(t => t.kind === 'video' && !t.locked && !t.hidden && t.clips.length)
    .toSorted((a, b) => b.clips.reduce((n, c) => n + c.duration, 0) - a.clips.reduce((n, c) => n + c.duration, 0))[0]

/** Frames for every clip: the short ones stay whole, the long ones get the same length. */
export function shares(lengths: number[], total: number): number[] {
  const result = lengths.map(() => 0)
  let left = total
  const order = lengths.map((_, i) => i).toSorted((a, b) => lengths[a] - lengths[b])
  order.forEach((i, k) => {
    result[i] = Math.min(lengths[i], Math.floor(left / (order.length - k)))
    left -= result[i]
  })
  return result
}

/** True when a video of this length can be made: it is shorter than now, and every clip stays long enough to be seen. */
export function canFit(p: Project, seconds: number) {
  const main = mainTrack(p)
  return !!main && projectDuration(p) > seconds + 0.05 && seconds / main.clips.length >= SHORTEST
}

/** Shortens a project to a length. Of a long clip the part with the most sound stays; titles and music move along. */
export function fitProject(p: Project, seconds: number, loudness: Loudness = () => 0): Project {
  const main = mainTrack(p)
  if (!main || !canFit(p, seconds)) return p
  const clips = sortClips(main.clips) as MediaClip[]
  const keep = shares(clips.map(c => Math.round(c.duration * p.fps)), Math.round(seconds * p.fps)).map(f => f / p.fps)
  const cuts: Range[] = []
  let at = 0
  clips.forEach((clip, i) => {
    const spare = clip.duration - keep[i]
    let from = 0
    if (spare > 0.01 && clip.kind === 'video') {
      // The beginning wins unless another place is clearly livelier.
      let best = loudness(clip, clip.start, clip.start + keep[i]) * 1.1
      for (let s = 0.25; s <= spare; s += 0.25) {
        const start = Math.round(s * p.fps) / p.fps
        const level = loudness(clip, clip.start + start, clip.start + start + keep[i])
        if (level > best) [best, from] = [level, start]
      }
    }
    // Everything before the kept part goes, the gap before the clip as well.
    cuts.push([at, clip.start + from])
    at = clip.start + from + keep[i]
  })
  cuts.push([at, Math.max(at, projectDuration(p))])
  const next = cutRanges(p, main.id, cuts.filter(([a, b]) => b - a > 1e-6))
  // Every clip has one piece left. They stand close together to the frame, a gap of a hair would flash black, and keep their joins.
  const starts = keep.map((_, i) => keep.slice(0, i).reduce((n, k) => n + k, 0))
  return {
    ...next, tracks: next.tracks.map(t => (t.id !== main.id || t.clips.length !== clips.length ? t : {
      ...t, clips: t.clips.map((c, i) => ({ ...c, start: starts[i], duration: keep[i], transition: clips[i].transition, fadeIn: Math.min(clips[i].fadeIn, keep[i]), fadeOut: Math.min(clips[i].fadeOut, keep[i]) }) as MediaClip),
    })),
  }
}
