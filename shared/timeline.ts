// Pure timeline maths. No DOM and no server code here, so the tests run it directly.
import type { Animated, Aspect, Clip, Key, MediaClip, Project, SpeedPoint, TextClip, Track, Transform, Word } from './types.ts'

export const MIN_CLIP = 0.1
const EPS = 1e-6

export const uid = () => Math.random().toString(36).slice(2, 10)
export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
export const clipEnd = (c: Clip) => c.start + c.duration
export const snapToFrame = (t: number, fps: number) => Math.round(t * fps) / fps

export function projectDuration(p: Pick<Project, 'tracks'>) {
  let end = 0
  for (const track of p.tracks) for (const clip of track.clips) end = Math.max(end, clipEnd(clip))
  return end
}

const RATIOS: Record<Aspect, [number, number]> = { '16:9': [16, 9], '9:16': [9, 16], '1:1': [1, 1], '4:5': [4, 5] }

/** Frame size where the shorter side has the given number of pixels. Always even, as H.264 needs. */
export function frameSize(aspect: Aspect, shortSide: number): { width: number; height: number } {
  const [w, h] = RATIOS[aspect]
  const k = shortSide / Math.min(w, h)
  const even = (v: number) => Math.round(v / 2) * 2
  return { width: even(w * k), height: even(h * k) }
}

export const isActive = (c: Clip, t: number) => t >= c.start - EPS && t < clipEnd(c) - EPS

// Speed

type Paced = Pick<MediaClip, 'speed' | 'curve'>

/** Growth of the speed per source second between two points. */
const slope = (a: SpeedPoint, b: SpeedPoint) => (b.v - a.v) / (b.s - a.s)
const isFlat = (k: number, length: number) => Math.abs(k * length) < 1e-9

/** Speed at a moment of the source. */
export function speedAt(c: Paced, s: number) {
  const p = c.curve
  if (!p?.length) return c.speed
  if (s <= p[0].s) return p[0].v
  for (let i = 1; i < p.length; i++) if (s < p[i].s) return p[i - 1].v + slope(p[i - 1], p[i]) * (s - p[i - 1].s)
  return p.at(-1)!.v
}

/** Seconds of playback between the first point of the curve and a moment of the source. */
function playTime(c: Paced, s: number) {
  const p = c.curve
  if (!p?.length) return s / c.speed
  if (s <= p[0].s) return (s - p[0].s) / p[0].v
  let time = 0
  for (let i = 1; i < p.length; i++) {
    const [a, b] = [p[i - 1], p[i]]
    const k = slope(a, b)
    const length = Math.min(s, b.s) - a.s
    time += isFlat(k, b.s - a.s) ? length / a.v : Math.log((a.v + k * length) / a.v) / k
    if (s <= b.s) return time
  }
  return time + (s - p.at(-1)!.s) / p.at(-1)!.v
}

/** The opposite of playTime. */
function sourceAt(c: Paced, time: number) {
  const p = c.curve
  if (!p?.length) return time * c.speed
  if (time <= 0) return p[0].s + time * p[0].v
  for (let i = 1; i < p.length; i++) {
    const [a, b] = [p[i - 1], p[i]]
    const k = slope(a, b)
    const flat = isFlat(k, b.s - a.s)
    const length = flat ? (b.s - a.s) / a.v : Math.log(b.v / a.v) / k
    if (time <= length) return a.s + (flat ? time * a.v : (a.v * Math.expm1(k * time)) / k)
    time -= length
  }
  return p.at(-1)!.s + time * p.at(-1)!.v
}

/** Playback seconds between two moments of the source. Negative when `to` is earlier. */
export const timeBetween = (c: Paced, from: number, to: number) => playTime(c, to) - playTime(c, from)

/** Time inside the source file for a timeline moment. */
export const sourceTime = (c: MediaClip, t: number) =>
  c.curve?.length ? sourceAt(c, playTime(c, c.offset) + t - c.start) : c.offset + (t - c.start) * c.speed

/** Source moment where the clip ends. */
export const sourceEnd = (c: MediaClip) => sourceTime(c, clipEnd(c))

// Keys

/** Value of a list of keys. */
export function keyValue(keys: Key[], t: number) {
  const next = keys.findIndex(k => k.t > t)
  if (next === 0) return keys[0].v
  if (next < 0) return keys.at(-1)!.v
  const a = keys[next - 1]
  const b = keys[next]
  if (a.ease === 'hold') return a.v
  const u = (t - a.t) / (b.t - a.t)
  return a.v + (b.v - a.v) * (a.ease === 'smooth' ? u * u * (3 - 2 * u) : u)
}

const fixedValue = (c: Clip, prop: Animated) => (prop !== 'volume' ? c.transform[prop] : c.type === 'media' ? c.volume : 1)

/** Value of a property `local` seconds after the start of the clip. */
export function valueAt(c: Clip, prop: Animated, local: number) {
  const keys = c.keys?.[prop]
  return keys?.length ? keyValue(keys, local) : fixedValue(c, prop)
}

export function transformAt(c: Clip, local: number): Transform {
  if (!c.keys) return c.transform
  const at = (prop: keyof Transform) => valueAt(c, prop, local)
  return { x: at('x'), y: at('y'), scale: at('scale'), rotation: at('rotation'), opacity: at('opacity') }
}

/** Two moments closer than this are one key. */
export const KEY_GAP = 0.012

const withKeys = <T extends Clip>(c: T, prop: Animated, list: Key[]): T => {
  const keys = { ...c.keys, [prop]: list }
  if (!list.length) delete keys[prop]
  return { ...c, keys: Object.keys(keys).length ? keys : undefined }
}

/** Sets a property: the key at this moment when the property has keys, the fixed value otherwise. */
export function setValue<T extends Clip>(c: T, prop: Animated, v: number, local: number): T {
  const keys = c.keys?.[prop]
  if (keys?.length) return putKey(c, prop, v, local)
  if (prop === 'volume') return { ...c, volume: v }
  return { ...c, transform: { ...c.transform, [prop]: v } }
}

export function putKey<T extends Clip>(c: T, prop: Animated, v: number, local: number): T {
  const keys = c.keys?.[prop] ?? []
  const old = keys.find(k => Math.abs(k.t - local) < KEY_GAP)
  const ease = old?.ease ?? keys.findLast(k => k.t < local)?.ease ?? 'smooth'
  return withKeys(c, prop, [...keys.filter(k => k !== old), { t: old?.t ?? local, v, ease }].sort((a, b) => a.t - b.t))
}

/** Removing the last key leaves its value as the fixed one. */
export function dropKey<T extends Clip>(c: T, prop: Animated, local: number): T {
  const keys = c.keys?.[prop] ?? []
  const rest = keys.filter(k => Math.abs(k.t - local) >= KEY_GAP)
  if (rest.length === keys.length) return c
  const next = withKeys(c, prop, rest)
  return rest.length ? next : setValue(next, prop, keys[0].v, 0)
}

export const hasKey = (c: Clip, prop: Animated, local: number) => !!c.keys?.[prop]?.some(k => Math.abs(k.t - local) < KEY_GAP)

/** Moments of all keys inside the clip. */
export function keyTimes(c: Clip) {
  const all = Object.values(c.keys ?? {}).flat().map(k => k.t).filter(t => t >= -EPS && t <= c.duration + EPS).sort((a, b) => a - b)
  return all.filter((t, i) => !i || t - all[i - 1] >= KEY_GAP)
}

const mapKeys = <T extends Clip>(c: T, fn: (k: Key) => Key | null): T => {
  if (!c.keys) return c
  const entries = Object.entries(c.keys).map(([prop, list]) => [prop, list.map(fn).filter(k => k !== null).sort((a, b) => a.t - b.t)] as const)
  return { ...c, keys: Object.fromEntries(entries) }
}
const shiftKeys = <T extends Clip>(c: T, by: number) => (by ? mapKeys(c, k => ({ ...k, t: k.t + by })) : c)

/** Moves every key of one moment. Keys already standing at the new place are replaced. */
export function moveKeys<T extends Clip>(c: T, from: number, to: number): T {
  if (!c.keys || Math.abs(from - to) < KEY_GAP) return c
  let next: T = c
  for (const [prop, list] of Object.entries(c.keys) as [Animated, Key[]][]) {
    const moved = list.find(k => Math.abs(k.t - from) < KEY_GAP)
    if (!moved) continue
    const rest = list.filter(k => k !== moved && Math.abs(k.t - to) >= KEY_GAP)
    next = withKeys(next, prop, [...rest, { ...moved, t: to }].sort((a, b) => a.t - b.t))
  }
  return next
}

export const setEase = <T extends Clip>(c: T, local: number, ease: Key['ease']): T => mapKeys(c, k => (Math.abs(k.t - local) < KEY_GAP ? { ...k, ease } : k))

// Transitions

const TOUCH = 1e-3
export const previousClip = (track: Track, clip: Clip) => track.clips.find((c): c is MediaClip => c.type === 'media' && c.id !== clip.id && Math.abs(clipEnd(c) - clip.start) < TOUCH)

/** The change that leads into a clip. It lies half before and half after the cut. */
export function transitionInto(track: Track, clip: Clip) {
  if (clip.type !== 'media' || !clip.transition) return null
  const from = previousClip(track, clip)
  if (!from) return null
  // At most half of each clip, so that two changes never meet inside one clip.
  const half = Math.min(clip.transition.duration, from.duration, clip.duration) / 2
  return { from, to: clip, half, ...clip.transition }
}

/** How long a clip plays before its start and after its end because of transitions. */
export function handles(track: Track, clip: Clip) {
  const next = track.clips.find(c => c.type === 'media' && c.transition && c.id !== clip.id && Math.abs(c.start - clipEnd(clip)) < TOUCH)
  return { before: transitionInto(track, clip)?.half ?? 0, after: (next && transitionInto(track, next)?.half) ?? 0 }
}

/** The clip takes part in the picture or the sound at the moment, transitions included. */
export function isShown(track: Track, clip: Clip, t: number) {
  const { before, after } = handles(track, clip)
  return t >= clip.start - before - EPS && t < clipEnd(clip) + after - EPS
}

/** Transition running on the track at the moment. */
export function transitionAt(track: Track, t: number) {
  for (const clip of track.clips) {
    const change = transitionInto(track, clip)
    if (change && t >= clip.start - change.half - EPS && t < clip.start + change.half - EPS)
      return { ...change, progress: clamp((t - clip.start + change.half) / (2 * change.half), 0, 1) }
  }
  return null
}

/** Loudness of a clip: volume, fades and the crossfade of transitions. */
export function soundLevel(track: Track, clip: MediaClip, t: number) {
  const { before, after } = handles(track, clip)
  let level = valueAt(clip, 'volume', t - clip.start) * fadeLevel({ ...clip, fadeIn: before ? 0 : clip.fadeIn, fadeOut: after ? 0 : clip.fadeOut }, clamp(t, clip.start, clipEnd(clip)))
  const quarter = (share: number) => Math.sin((clamp(share, 0, 1) * Math.PI) / 2)
  if (before) level *= quarter((t - clip.start + before) / (2 * before))
  if (after) level *= quarter((clipEnd(clip) + after - t) / (2 * after))
  return level
}

/** 0..1 envelope made of the fade in and the fade out. */
export function fadeLevel(c: Clip, t: number) {
  const local = t - c.start
  let level = 1
  if (c.fadeIn > 0) level = Math.min(level, local / c.fadeIn)
  if (c.fadeOut > 0) level = Math.min(level, (c.duration - local) / c.fadeOut)
  return clamp(level, 0, 1)
}

export function findClip(p: Project, clipId: string): { track: Track; clip: Clip } | undefined {
  for (const track of p.tracks) {
    const clip = track.clips.find(c => c.id === clipId)
    if (clip) return { track, clip }
  }
}

export const sortClips = (clips: Clip[]) => [...clips].sort((a, b) => a.start - b.start)

/** Closest start where a clip of this length fits on the track without covering another clip. */
export function freeStart(track: Track, wanted: number, duration: number, ignoreIds: string[] = []): number {
  const others = sortClips(track.clips.filter(c => !ignoreIds.includes(c.id)))
  const target = Math.max(0, wanted)
  let best = Infinity
  let from = 0
  const consider = (gapStart: number, gapEnd: number) => {
    if (gapEnd - gapStart < duration - EPS) return
    const start = clamp(target, gapStart, gapEnd - duration)
    if (Math.abs(start - target) < Math.abs(best - target)) best = start
  }
  for (const clip of others) {
    consider(from, clip.start)
    from = Math.max(from, clipEnd(clip))
  }
  consider(from, Infinity)
  return best
}

/** Cuts a clip in two at a timeline moment, or returns null when the cut is too close to an edge. */
export function splitClip(clip: Clip, t: number): [Clip, Clip] | null {
  const left = t - clip.start
  const right = clipEnd(clip) - t
  if (left < MIN_CLIP / 2 || right < MIN_CLIP / 2) return null
  const a = { ...clip, duration: left, fadeOut: 0, fadeIn: Math.min(clip.fadeIn, left) }
  const b = shiftKeys({ ...clip, id: uid(), start: t, duration: right, fadeIn: 0, fadeOut: Math.min(clip.fadeOut, right) }, -left)
  if (clip.type === 'media') {
    Object.assign(b, { offset: clip.kind === 'image' ? 0 : sourceTime(clip, t), transition: undefined })
  } else if (clip.words) {
    const first = clip.words.filter(w => (w.start + w.end) / 2 < left)
    const second = clip.words.filter(w => (w.start + w.end) / 2 >= left)
    if (first.length && second.length) {
      Object.assign(a, { words: first.map(w => ({ ...w, end: Math.min(w.end, left) })), text: joinWords(first) })
      Object.assign(b, {
        words: second.map(w => ({ ...w, start: Math.max(0, w.start - left), end: w.end - left })),
        text: joinWords(second),
      })
    }
  }
  return [a as Clip, b as Clip]
}

/** New edge position after trimming, kept inside the neighbours and the source file. */
export function trimClip(track: Track, clip: Clip, edge: 'start' | 'end', t: number, sourceDuration: number): Clip {
  const others = track.clips.filter(c => c.id !== clip.id)
  const end = clipEnd(clip)
  const bounded = clip.type === 'media' && clip.kind !== 'image'
  if (edge === 'start') {
    let min = Math.max(0, ...others.filter(c => clipEnd(c) <= clip.start + EPS).map(clipEnd))
    if (bounded) min = Math.max(min, clip.start - timeBetween(clip, 0, clip.offset))
    const start = clamp(t, min, end - MIN_CLIP)
    const delta = start - clip.start
    const next = shiftKeys({ ...clip, start, duration: end - start }, -delta)
    if (next.type === 'media' && bounded) next.offset = Math.max(0, sourceTime(clip as MediaClip, start))
    if (next.type === 'text' && next.words)
      next.words = next.words.map(w => ({ ...w, start: Math.max(0, w.start - delta), end: Math.max(0, w.end - delta) }))
    return next
  }
  let max = Math.min(Infinity, ...others.filter(c => c.start >= end - EPS).map(c => c.start))
  if (bounded) max = Math.min(max, clip.start + timeBetween(clip, clip.offset, sourceDuration))
  return { ...clip, duration: clamp(t, clip.start + MIN_CLIP, Math.max(max, clip.start + MIN_CLIP)) - clip.start }
}

/** Changes the speed and keeps the same piece of the source, unless the next clip is in the way. Keys stay on the same moments of the picture. */
export function changeSpeed(track: Track, clip: MediaClip, pace: number | SpeedPoint[]): MediaClip {
  const paced: Paced = typeof pace === 'number' ? { speed: pace, curve: undefined } : { speed: clip.speed, curve: pace }
  const wanted = timeBetween(paced, clip.offset, sourceEnd(clip))
  const next = Math.min(Infinity, ...track.clips.filter(c => c.id !== clip.id && c.start >= clipEnd(clip) - EPS).map(c => c.start))
  const duration = Math.max(MIN_CLIP, Math.min(wanted, next - clip.start))
  return mapKeys({ ...clip, ...paced, duration }, k => ({ ...k, t: timeBetween(paced, clip.offset, sourceTime(clip, clip.start + k.t)) }))
}

/** Removes clips and closes the hole each of them leaves on its own track. */
export function rippleDelete(track: Track, ids: string[]): Track {
  let shift = 0
  const clips: Clip[] = []
  for (const clip of sortClips(track.clips)) {
    if (ids.includes(clip.id)) shift += clip.duration
    else clips.push(shift ? { ...clip, start: clip.start - shift } : clip)
  }
  return { ...track, clips }
}

/** Closest snap point within the tolerance, or null. */
export function snap(t: number, points: number[], tolerance: number): number | null {
  let best: number | null = null
  for (const p of points)
    if (Math.abs(p - t) <= tolerance && (best === null || Math.abs(p - t) < Math.abs(best - t))) best = p
  return best
}

// Captions

export const joinWords = (words: Word[]) => words.map(w => w.text).join(' ')

/** Groups words into captions: a new one starts on a pause, after a sentence, or when the line is full. */
export function groupWords(words: Word[], maxWords: number, maxChars: number, pause = 0.6): Word[][] {
  const groups: Word[][] = []
  let current: Word[] = []
  for (const word of words) {
    const last = current.at(-1)
    if (last) {
      const full = current.length >= maxWords || joinWords([...current, word]).length > maxChars
      const sentence = /[.!?…]["»”)]?$/.test(last.text)
      if (full || sentence || word.start - last.end > pause) {
        groups.push(current)
        current = []
      }
    }
    current.push(word)
  }
  if (current.length) groups.push(current)
  // "с", "и", "в" at the end of a caption read better at the start of the next one.
  for (let i = 0; i + 1 < groups.length; i++) {
    const [group, next] = [groups[i], groups[i + 1]]
    const last = group.at(-1)!
    if (group.length < 3 || !/^\p{L}{1,2}$/u.test(last.text) || next[0].start - last.end > pause) continue
    if (joinWords([last, ...next]).length <= maxChars) next.unshift(group.pop()!)
  }
  return groups
}

/** Turns timeline words into caption timings. A caption stays until the next one when the gap is short. */
export function captionTimings(groups: Word[][], hold = 0.35) {
  return groups.map((group, i) => {
    const start = group[0].start
    const next = groups[i + 1]?.[0].start ?? Infinity
    const end = Math.max(start + MIN_CLIP, Math.min(next, group.at(-1)!.end + hold))
    return {
      start,
      duration: Math.min(end, next) - start,
      text: joinWords(group),
      words: group.map(w => ({ text: w.text, start: w.start - start, end: w.end - start })),
    }
  }).filter(c => c.duration > 0.02)
}

/** Keeps word times after the text is edited. New word counts share the old time by word length. */
export function retimeWords(old: Word[], text: string): Word[] {
  const parts = text.split(/\s+/).filter(Boolean)
  if (!parts.length || !old.length) return []
  if (parts.length === old.length) return parts.map((t, i) => ({ ...old[i], text: t }))
  const from = old[0].start
  const span = old.at(-1)!.end - from
  const total = parts.reduce((n, p) => n + p.length, 0)
  let at = from
  return parts.map(t => {
    const start = at
    at += (span * t.length) / total
    return { text: t, start, end: at }
  })
}

function srtTime(t: number) {
  const ms = Math.round(t * 1000)
  const pad = (n: number, l = 2) => String(n).padStart(l, '0')
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`
}

export const toSrt = (clips: Clip[]) =>
  sortClips(clips)
    .filter((c): c is TextClip => c.type === 'text')
    .map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(clipEnd(c))}\n${c.text}\n`)
    .join('\n')

/** Puts a track to another place among the picture tracks. The upper one covers the lower ones; sounds stay below. */
export function moveTrack(p: Project, id: string, to: number): Project {
  const from = p.tracks.findIndex(t => t.id === id)
  const last = p.tracks.filter(t => t.kind !== 'audio').length - 1
  if (from < 0 || p.tracks[from].kind === 'audio') return p
  const at = clamp(to, 0, last)
  return at === from ? p : { ...p, tracks: p.tracks.toSpliced(from, 1).toSpliced(at, 0, p.tracks[from]) }
}

/** The picture under a title: the highest one that lies below its track. */
export function clipUnder(p: Project, text: Clip): MediaClip | undefined {
  const own = p.tracks.findIndex(t => t.clips.some(c => c.id === text.id))
  const at = text.start + text.duration / 2
  for (const track of p.tracks.slice(own + 1)) {
    if (track.kind !== 'video' || track.hidden) continue
    const clip = track.clips.find((c): c is MediaClip => c.type === 'media' && c.start <= at && at < clipEnd(c))
    if (clip) return clip
  }
}

/** Puts a title behind the person: a silent copy of the picture without its background goes above the title. */
export function textBehind(p: Project, textId: string, ids: [copy: string, over: string, text: string]): Project {
  const found = findClip(p, textId)
  const under = found && clipUnder(p, found.clip)
  if (!found || !under) return p
  let copy: MediaClip = { ...under, transition: undefined, fadeIn: 0, fadeOut: 0 }
  if (found.clip.start > copy.start) copy = (splitClip(copy, found.clip.start)?.[1] as MediaClip) ?? copy
  if (clipEnd(found.clip) < clipEnd(copy)) copy = (splitClip(copy, clipEnd(found.clip))?.[0] as MediaClip) ?? copy
  const { volume: _loud, ...keys } = copy.keys ?? {}
  copy = { ...copy, id: ids[0], volume: 0, cutout: true, keys: Object.keys(keys).length ? keys : undefined, larger: undefined }
  const blank = { muted: false, hidden: false }
  const over: Track = { id: ids[1], kind: 'video', name: 'Видео', ...blank, clips: [copy] }
  const text: Track = { id: ids[2], kind: 'text', name: 'Текст', ...blank, clips: [found.clip] }
  // The title gets a track of its own, so that the others keep their place.
  const rest = p.tracks.map(t => (t.id === found.track.id ? { ...t, clips: t.clips.filter(c => c.id !== textId) } : t)).filter(t => t.id !== found.track.id || t.clips.length)
  const at = rest.findIndex(t => t.clips.some(c => c.id === under.id))
  return { ...p, tracks: rest.toSpliced(at, 0, over, text) }
}
