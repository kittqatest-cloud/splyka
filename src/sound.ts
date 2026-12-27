// What is heard in the library files: loudness and words. Loaded once and used by the timeline, the text panel and the music that gives way to a voice.
import { duckLevel, isDucked, PEAKS_PER_SECOND, speechTimes, type Heard } from '../shared/duck.ts'
import { sourceTime } from '../shared/timeline.ts'
import type { Media, MediaClip, Project, Word } from '../shared/types.ts'
import { api, mediaUrl } from './api.ts'

const peaks = new Map<string, Uint8Array | Promise<Uint8Array | null>>()
const words = new Map<string, Word[] | Promise<Word[] | null>>()
const watchers = new Set<() => void>()
/** Grows when something has been loaded or written down. */
let version = 0
export const heardVersion = { get: () => version, subscribe: (fn: () => void) => (watchers.add(fn), () => void watchers.delete(fn)) }
const changed = () => {
  version++
  watchers.forEach(fn => fn())
}

export function loadPeaks(id: string): Promise<Uint8Array | null> {
  const known = peaks.get(id)
  if (known) return Promise.resolve(known)
  const loading = fetch(mediaUrl(id, 'peaks')).then(async res => {
    if (!res.ok) throw new Error('No peaks')
    const data = new Uint8Array(await res.arrayBuffer())
    peaks.set(id, data)
    changed()
    return data
  }).catch(() => (peaks.delete(id), null))
  peaks.set(id, loading)
  return loading
}
export const peaksOf = (id: string) => {
  const known = peaks.get(id)
  return known instanceof Uint8Array ? known : undefined
}

export async function loadWords(media: Media[], fresh?: string) {
  if (fresh) words.delete(fresh)
  await Promise.all(media.filter(m => m.spoken || m.id === fresh).map(m => {
    if (!words.has(m.id)) words.set(m.id, api.words(m.id).then(t => {
      words.set(m.id, t.words)
      changed()
      return t.words
    }).catch(() => (words.delete(m.id), null)))
    return words.get(m.id)
  }))
}
export const wordsOf = (id: string) => {
  const known = words.get(id)
  return Array.isArray(known) ? known : undefined
}

const heard: Heard = { peaks: peaksOf, words: id => (wordsOf(id)?.length ? wordsOf(id) : undefined) }
let last: { tracks: Project['tracks']; version: number; times: [number, number][] } | null = null

/** Loudness of music under a voice at a moment. */
export function duckAt(project: Project, clip: MediaClip, t: number) {
  if (clip.duck === undefined) return 1
  if (last?.tracks !== project.tracks || last.version !== version) last = { tracks: project.tracks, version, times: speechTimes(project, heard) }
  return duckLevel(clip, last.times, t)
}
/** Gets everything ready that the lowering of music needs. */
export function prepareDuck(project: Project, media: Media[]) {
  if (!isDucked(project)) return
  const used = new Set(project.tracks.flatMap(t => t.clips.flatMap(c => (c.type === 'media' && c.kind !== 'image' && c.duck === undefined ? [c.mediaId] : []))))
  const files = media.filter(m => used.has(m.id) && m.hasAudio && m.status === 'ready')
  void loadWords(files)
  for (const m of files) if (!m.spoken) void loadPeaks(m.id)
}

/** Average loudness of a stretch of the timeline inside a clip, 0..255. */
export function loudnessOf(clip: MediaClip, from: number, to: number) {
  const data = peaksOf(clip.mediaId)
  if (!data || to <= from) return 0
  const a = Math.floor(sourceTime(clip, from) * PEAKS_PER_SECOND)
  const b = Math.max(a + 1, Math.ceil(sourceTime(clip, to) * PEAKS_PER_SECOND))
  let sum = 0
  for (let i = a; i < b; i++) sum += data[i] ?? 0
  return sum / (b - a)
}
