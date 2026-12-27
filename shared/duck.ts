// Music gets quieter while somebody speaks. The preview and the export both read the level from here.
import { clipEnd, sourceTime, timeBetween } from './timeline.ts'
import type { MediaClip, Project, Word } from './types.ts'

export const PEAKS_PER_SECOND = 50
export interface Heard {
  /** Loudness of the file, 0..255, fifty times a second. */
  peaks: (mediaId: string) => Uint8Array | undefined
  words: (mediaId: string) => Word[] | undefined
}

/** Pauses shorter than this do not bring the music back. */
const JOIN = 0.8
const DOWN = 0.3
const UP = 0.6

export const isDucked = (project: Project) => project.tracks.some(t => !t.muted && t.clips.some(c => c.type === 'media' && c.duck !== undefined))

/** When somebody speaks on the timeline. Words are used where the file has them, loudness elsewhere. */
export function speechTimes(project: Project, heard: Heard): [number, number][] {
  const out: [number, number][] = []
  for (const track of project.tracks) {
    if (track.muted) continue
    for (const clip of track.clips) {
      if (clip.type !== 'media' || clip.kind === 'image' || clip.duck !== undefined || (clip.volume <= 0 && !clip.keys?.volume)) continue
      out.push(...inClip(clip, heard))
    }
  }
  out.sort((a, b) => a[0] - b[0])
  const joined: [number, number][] = []
  for (const [a, b] of out) {
    const last = joined.at(-1)
    if (last && a - last[1] < JOIN) last[1] = Math.max(last[1], b)
    else joined.push([a, b])
  }
  return joined.filter(([a, b]) => b - a > 0.15)
}

function inClip(clip: MediaClip, heard: Heard): [number, number][] {
  const end = clipEnd(clip)
  const words = heard.words(clip.mediaId)
  if (words) {
    const at = (s: number) => clip.start + timeBetween(clip, clip.offset, s)
    return words.map(w => [Math.max(clip.start, at(w.start)), Math.min(end, at(w.end))] as [number, number]).filter(([a, b]) => b > a)
  }
  const peaks = heard.peaks(clip.mediaId)
  if (!peaks?.length) return []
  const loud = peaks.toSorted()[Math.floor(peaks.length * 0.95)]
  const limit = Math.max(10, loud * 0.2)
  const out: [number, number][] = []
  const step = 1 / PEAKS_PER_SECOND
  let from = -1
  let last = -1
  for (let t = clip.start; t < end; t += step) {
    if ((peaks[Math.floor(sourceTime(clip, t) * PEAKS_PER_SECOND)] ?? 0) < limit) continue
    if (from >= 0 && t - last > 0.25) {
      out.push([from, last + step])
      from = -1
    }
    if (from < 0) from = t
    last = t
  }
  if (from >= 0) out.push([from, last + step])
  return out
}

/** How much of the lowering works at the moment, 0..1. The music goes down a little before the voice begins. */
export function duckShare(times: [number, number][], t: number) {
  let lo = 0
  let hi = times.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (times[mid][1] < t) lo = mid + 1
    else hi = mid
  }
  const ease = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v))
  const next = times[lo]
  const previous = times[lo - 1]
  return Math.max(next ? ease((t - next[0]) / DOWN + 1) : 0, previous ? ease(1 - (t - previous[1]) / UP) : 0)
}
export const duckLevel = (clip: MediaClip, times: [number, number][], t: number) => (clip.duck === undefined ? 1 : 1 - (1 - clip.duck) * duckShare(times, t))
