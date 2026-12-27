// Editing by text: words on the timeline, pauses, filler words, and cutting stretches of time out of the project.
import { clipEnd, joinWords, MIN_CLIP, snapToFrame, sortClips, sourceEnd, sourceTime, splitClip, timeBetween } from './timeline.ts'
import type { Clip, MediaClip, Project, TextClip, Track, Word } from './types.ts'

export type Range = [number, number]
export type WordsOf = (mediaId: string) => Word[] | undefined

/** A word at its place on the timeline. */
export interface Said extends Word {
  clipId: string
  /** Number of the word in the file. */
  index: number
}

const sounding = (track: Track) => sortClips(track.clips).filter((c): c is MediaClip => c.type === 'media' && c.kind !== 'image')

/** Everything said on the track, in order. */
export function wordsOnTrack(track: Track, wordsOf: WordsOf): Said[] {
  return sounding(track).flatMap(clip => {
    const end = sourceEnd(clip)
    const at = (s: number) => clip.start + timeBetween(clip, clip.offset, s)
    return (wordsOf(clip.mediaId) ?? []).flatMap((w, index) => {
      const middle = (w.start + w.end) / 2
      if (middle < clip.offset || middle >= end) return []
      return [{ text: w.text, clipId: clip.id, index, start: Math.max(clip.start, at(w.start)), end: Math.min(clipEnd(clip), at(w.end)) }]
    })
  })
}

export interface Pause {
  start: number
  end: number
  /** Position in the list of words before which the pause stands. */
  before: number
  /** Something is heard in it, but it is not a word: "э-э", a cough, a laugh. */
  noisy: boolean
  /** The clip begins or ends with this pause, so nothing has to be kept on that side. */
  opens?: boolean
  closes?: boolean
}

/** Silence kept where a pause was, so that phrases do not stick together. */
export const KEEP = 0.24

/** Stretches without words. Only clips where somebody speaks are looked at. */
export function findPauses(track: Track, words: Said[], min: number, loudness?: (clip: MediaClip, from: number, to: number) => number): Pause[] {
  const out: Pause[] = []
  for (const clip of sounding(track)) {
    const mine = words.flatMap((w, i) => (w.clipId === clip.id ? [{ ...w, i }] : []))
    if (!mine.length) continue
    const level = loudness ? mine.reduce((n, w) => n + loudness(clip, w.start, w.end), 0) / mine.length : 0
    const edges = [{ end: clip.start, i: mine[0].i - 1 }, ...mine]
    edges.forEach((w, n) => {
      const next = edges[n + 1]
      const end = n + 1 < edges.length ? (next as Said).start : clipEnd(clip)
      if (end - w.end <= min) return
      const quiet = loudness ? loudness(clip, w.end + 0.08, end - 0.08) < level * 0.3 : true
      out.push({ start: w.end, end, before: w.i + 1, noisy: !quiet, ...(n ? {} : { opens: true }), ...(n + 1 < edges.length ? {} : { closes: true }) })
    })
  }
  return out
}

/** What has to be cut out to make the pauses short. */
export const pauseRanges = (pauses: Pause[]): Range[] => pauses.map(p => [p.opens ? p.start : p.start + KEEP / 2, p.closes ? p.end : p.end - KEEP / 2] as Range).filter(r => r[1] - r[0] > 0.05)

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}'’]+/gu, '')
/** Hesitation: "э", "эм", "ммм", "uh", "um". */
const SOUND = /^(э+|э+м+|м{2,}|а{2,}|е{2,}м*|[гх]м+|u+h+|u+m+|e+r+m*|h+m+)$/
const FILLERS = ['ну', 'вот', 'типа', 'короче', 'значит', 'как бы', 'в общем', 'это самое', 'так сказать', 'собственно', 'от', 'типу', 'коротше', 'значить', 'як би', 'like', 'you know', 'basically', 'literally', 'i mean']

export interface Filler {
  name: string
  /** Hesitation and repeats can go without a look, ordinary words need one. */
  safe: boolean
  /** Positions of the words, several for a phrase. */
  places: number[][]
}

export function findFillers(words: Pick<Word, 'text'>[]): Filler[] {
  const found = new Map<string, Filler>()
  const add = (name: string, safe: boolean, place: number[]) => {
    const item = found.get(name) ?? { name, safe, places: [] }
    item.places.push(place)
    found.set(name, item)
  }
  const texts = words.map(w => plain(w.text))
  texts.forEach((text, i) => {
    const pair = `${text} ${texts[i + 1] ?? ''}`
    if (SOUND.test(text)) add('э-э, м-м', true, [i])
    else if (text && text === texts[i + 1] && !/^(\d+|да|нет|очень|так|ні|дуже|yes|no|very)$/.test(text)) add('повторы', true, [i])
    else if (FILLERS.includes(pair)) add(pair, false, [i, i + 1])
    else if (FILLERS.includes(text)) add(text, false, [i])
  })
  return [...found.values()].sort((a, b) => Number(b.safe) - Number(a.safe) || b.places.length - a.places.length)
}

/** Time taken by words from first to last. The pause before them stays, the one after them goes. */
export function wordRange(words: Said[], first: number, last: number): Range {
  const next = words[last + 1]
  const previous = words[first - 1]
  const from = Math.max(previous?.end ?? 0, words[first].start - 0.04)
  const near = next && next.clipId === words[last].clipId && next.start - words[last].end < 1.5
  return [from, near ? Math.max(words[last].end, next.start - 0.04) : words[last].end + 0.06]
}

/** Sorted stretches without overlaps, on whole frames. */
export function tidy(ranges: Range[], fps: number): Range[] {
  const out: Range[] = []
  for (const [a, b] of ranges.map(r => r.map(v => snapToFrame(Math.max(0, v), fps)) as Range).filter(r => r[1] > r[0]).sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1)
    if (last && a <= last[1] + 1e-6) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

/** Clips that play the same moment of the same file: picture and its separated sound. They have to be cut together. */
const together = (a: Clip, b: Clip) => a.type === 'media' && b.type === 'media' && a.kind !== 'image' && a.mediaId === b.mediaId && a.start < clipEnd(b) && b.start < clipEnd(a) &&
  Math.abs(sourceTime(a, Math.max(a.start, b.start)) - sourceTime(b, Math.max(a.start, b.start))) < 0.05

/**
 * Takes stretches of time out of the project. The clips of the speech track are cut, other clips move along with it:
 * music plays on without a jump, captions lose the words that are gone.
 */
export function cutRanges(project: Project, trackId: string, wanted: Range[]): Project {
  const speech = project.tracks.find(t => t.id === trackId)
  if (!speech) return project
  // A cut that ends almost at the edge of a clip goes up to the edge: no splinters are left.
  const edges = speech.clips.flatMap(c => [c.start, clipEnd(c)])
  const cuts = tidy(wanted.map(r => r.map(v => edges.find(e => Math.abs(e - v) < MIN_CLIP) ?? v) as Range), project.fps * 4)
  if (!cuts.length) return project
  const move = (t: number) => cuts.reduce((n, [a, b]) => n - Math.max(0, Math.min(t, b) - a), t)
  const gone = (t: number) => cuts.some(([a, b]) => t >= a && t < b)

  const slice = (clip: Clip): Clip[] => {
    const out: Clip[] = []
    let rest: Clip | null = clip
    for (const [a, b] of cuts) {
      if (!rest || b <= rest.start || a >= clipEnd(rest)) continue
      const left = splitClip(rest, a)
      if (left) {
        out.push(left[0])
        rest = left[1]
      } else if (a > rest.start + MIN_CLIP / 2) {
        out.push({ ...rest, duration: a - rest.start })
        rest = null
        break
      }
      // Rounding to frames may move the end of a cut a hair into the next clip: that clip stays whole.
      if (b - rest.start >= MIN_CLIP / 2) rest = splitClip(rest, b)?.[1] ?? null
    }
    if (rest) out.push(rest)
    return out.map(c => ({ ...c, start: move(c.start) }))
  }
  const slide = (clip: Clip): Clip[] => {
    const start = move(clip.start)
    const duration = move(clipEnd(clip)) - start
    if (duration < MIN_CLIP / 2) return []
    const next = { ...clip, start, duration } as Clip
    const words = (clip as TextClip).words
    if (clip.type !== 'text' || !words) return [next]
    const left = words.filter(w => !gone(clip.start + (w.start + w.end) / 2))
    if (!left.length) return []
    return [{
      ...next, text: left.length === words.length ? clip.text : joinWords(left),
      words: left.map(w => ({ ...w, start: move(clip.start + w.start) - start, end: move(clip.start + w.end) - start })),
    } as Clip]
  }
  return {
    ...project,
    markers: project.markers?.filter(m => !gone(m)).map(move),
    tracks: project.tracks.map(track => (track.locked ? track : {
      ...track, clips: sortClips(track.clips.flatMap(c => (track.id === trackId || speech.clips.some(s => together(c, s)) ? slice(c) : slide(c)))),
    })),
  }
}

/** Makes every second piece of the same shot a little closer, so a cut looks like a change of the camera. Doing it again changes nothing more. */
export function punchIn(track: Track, by = 1.12): Track {
  const clips = sortClips(track.clips)
  const out: Clip[] = []
  for (let i = 0; i < clips.length;) {
    // Pieces of one file that stand one after another.
    const run: MediaClip[] = []
    for (let c = clips[i]; c?.type === 'media' && c.kind === 'video' && !c.keys?.scale && (!run.length || (c.mediaId === run.at(-1)!.mediaId && Math.abs(clipEnd(run.at(-1)!) - c.start) < 0.01)); c = clips[i + run.length]) run.push(c)
    if (run.length < 2) {
      out.push(clips[i++])
      continue
    }
    const base = Math.min(...run.map(c => c.transform.scale))
    let near = false
    run.forEach((c, n) => {
      if (n && Math.abs(sourceEnd(run[n - 1]) - c.offset) > 0.01) near = !near
      out.push({ ...c, transform: { ...c.transform, scale: near ? base * by : base } })
    })
    i += run.length
  }
  return { ...track, clips: out }
}
