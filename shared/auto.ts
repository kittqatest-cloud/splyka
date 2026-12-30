// The automatic edit: turns a pile of videos and photos into a finished project of a chosen style and length.
// It knows how the pictures look (server/look-worker.ts), where it is loud, what is said and where the music has beats.
import { lively } from './lively.ts'
import { photoShow } from './photos.ts'
import { cutRanges, findFillers, findPauses, pauseRanges, punchIn, wordRange, wordsOnTrack, type WordsOf } from './speech.ts'
import { captionTimings, clamp, clipEnd, groupWords, snapToFrame, sortClips, timeBetween, uid } from './timeline.ts'
import type { Aspect, Clip, Grade, Look, Media, MediaClip, Project, TextClip, TextStyle, Track, Transition, Word } from './types.ts'

export type AutoStyle = 'dynamic' | 'warm' | 'cinema' | 'story'
/** What the user chose. Kept in the project, so that another version can be made later. */
export interface AutoWish {
  style: AutoStyle
  seconds: number
  aspect: Aspect
  files: string[]
  /** 'auto', '' for none, 'tune:phonk' for a track of ours, or the id of a library file. */
  music: string
  title: string
  /** Another number gives another version. */
  seed: number
}
export interface AutoMusic {
  mediaId: string
  duration: number
  /** Seconds of the file. */
  beats: number[]
  /** Where the full part begins. */
  main: number
}
export interface AutoInput {
  wish: AutoWish
  media: Media[]
  looks: Map<string, Look>
  music: AutoMusic | null
  /** Mean loudness of a file between two of its moments, from 0 to 255. */
  loudness: (mediaId: string, from: number, to: number) => number
  wordsOf: WordsOf
  /** Styles of the title and the captions come from the presets of the page. */
  title: TextStyle
  captions: TextStyle
}

const plain: Grade = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, temperature: 0, tint: 0, fade: 0, split: 0, sharpen: 0, vignette: 0 }
interface Manner {
  /** Beats per shot, one after another. */
  pattern: number[]
  /** Seconds a beat lasts without music. */
  beat: number
  /** How long a photo may stay at most. */
  photo: number
  /** How much movement is welcome, from -1 to 1. */
  motion: number
  grade: Grade
  volume: number
  mix: boolean
}
const MANNERS: Record<'warm' | 'cinema', Manner> = {
  warm: { pattern: [4, 4, 4, 6, 4, 4, 6], beat: 0.65, photo: 4.2, motion: -0.3, grade: { ...plain, temperature: 0.18, exposure: 0.05, shadows: 0.15, saturation: 0.06 }, volume: 0.35, mix: false },
  cinema: { pattern: [6, 4, 4, 6, 4, 8], beat: 0.8, photo: 5.5, motion: -0.1, grade: { ...plain, split: 0.6, contrast: 0.25, saturation: -0.08, vignette: 0.25 }, volume: 0.08, mix: true },
}

/** Numbers that look random and are the same for the same seed. */
function dice(seed: number) {
  let a = (seed * 2654435761) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const mean = (list: number[]) => (list.length ? list.reduce((n, v) => n + v, 0) / list.length : 0)
const at = (list: number[], share: number) => list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))] ?? 0
export const alike = (a: string, b: string) => [...a].reduce((n, c, i) => n + Number(c !== b[i]), 0) <= 8

/** From 0 for nothing in common to 1 for the same colours. */
export const sameScene = (a: Look, b: Look) => a.colours.reduce((n, v, i) => n + Math.min(v, b.colours[i]), 0)

/** How good every look of a file is. Around 1 is good, below 0.3 is not worth showing. */
export function worth(look: Look, motion: number, sharpness: number): number[] {
  return look.sharp.map((sharp, i) => {
    const crisp = clamp(sharp / Math.max(0.2, sharpness), 0, 1.3) / 1.3
    const light = clamp(Math.min((look.light[i] - 0.05) / 0.13, (0.97 - look.light[i]) / 0.12), 0, 1)
    const lively = clamp(look.motion[i] / 0.35, 0, 1)
    const people = Math.min(1, look.people[i] / 0.1)
    return light * (0.55 * crisp + 0.35 * people + 0.2 * (motion > 0 ? lively * motion : (1 - lively) * -motion) + 0.1)
  })
}

export interface Moment {
  mediaId: string
  kind: 'video' | 'image'
  /** Seconds of the file; both zero for a photo. */
  from: number
  to: number
  score: number
}
/** Nothing at the very edges of a recording: the hand is still reaching for the button there. */
const EDGE = 0.3

/** The best stretches of a video, none over another and none across a change of the shot. */
export function moments(media: Media, look: Look, length: number, values: number[], loud: (from: number, to: number) => number, random: () => number): Moment[] {
  const last = media.duration - (media.duration > length + 2 * EDGE ? EDGE : 0)
  const first = media.duration > length + 2 * EDGE ? EDGE : 0
  if (last - first < Math.min(length, 0.6)) return []
  const size = Math.min(length, last - first)
  const loudest = Math.max(1, ...Array.from({ length: Math.ceil(media.duration) }, (_, i) => loud(i, i + 1)))
  const all: Moment[] = []
  for (let from = first; from <= last - size + 1e-6; from += look.step) {
    const to = from + size
    const part = values.slice(Math.floor(from / look.step), Math.max(Math.floor(from / look.step) + 1, Math.ceil(to / look.step)))
    // One bad look spoils a stretch, so the worst one counts as well.
    const score = 0.7 * mean(part) + 0.3 * Math.min(...part) + 0.12 * (loud(from, to) / loudest) + 0.08 * random() - (look.shots.some(s => s > from + 0.1 && s < to - 0.1) ? 0.5 : 0)
    all.push({ mediaId: media.id, kind: 'video', from, to, score })
  }
  const picked: Moment[] = []
  for (const m of all.toSorted((a, b) => b.score - a.score)) if (!picked.some(p => m.from < p.to + 0.2 && p.from < m.to + 0.2)) picked.push(m)
  return picked
}

const blank = { muted: false, hidden: false }
const transform = () => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 })
export const newClip = (mediaId: string, kind: MediaClip['kind'], start: number, duration: number, extra: Partial<MediaClip> = {}): MediaClip =>
  ({ id: uid(), type: 'media', kind, mediaId, start, duration, offset: 0, speed: 1, volume: 1, fit: 'cover', flipX: false, fadeIn: 0, fadeOut: 0, transform: transform(), ...extra })
export const FPS = 30
const frameOf = (aspect: Aspect) => ({ '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5 })[aspect]

/** A clip that rushes in the middle and is calm at both ends. The stretch of the file is chosen so that it lasts as long as before. */
export function rush(clip: MediaClip, limit: number): MediaClip {
  const shape = (span: number): MediaClip => ({ ...clip, curve: [[0, 1], [0.25, 1], [0.42, 3.2], [0.6, 3.2], [0.78, 1], [1, 1]].map(([s, v]) => ({ s: clip.offset + s * span, v })) })
  let [low, high] = [clip.duration, clip.duration * 3]
  for (let i = 0; i < 24; i++) {
    const span = (low + high) / 2
    if (timeBetween(shape(span), clip.offset, clip.offset + span) < clip.duration) low = span
    else high = span
  }
  return clip.offset + high < limit ? shape(high) : clip
}

/** Shots of a wordless style with the moments of the files behind them. */
function shots({ wish, media, looks, music, loudness }: AutoInput, manner: Manner, random: () => number) {
  const files = wish.files.flatMap(id => media.find(m => m.id === id && m.kind !== 'audio' && looks.has(id)) ?? [])
  const sharpness = at(files.flatMap(f => looks.get(f.id)!.sharp), 0.7)
  const values = new Map(files.map(f => [f.id, worth(looks.get(f.id)!, manner.motion, sharpness)]))
  // Of photos that look the same only the best one stays.
  const photos = files.filter(f => f.kind === 'image').toSorted((a, b) => values.get(b.id)![0] - values.get(a.id)![0])
  const kept = photos.filter((p, i) => !photos.slice(0, i).some(q => alike(looks.get(q.id)!.hash, looks.get(p.id)!.hash)))

  // Beats of the timeline: the music starts a little before its full part.
  const pace = music && music.beats.length > 8 ? (music.beats.at(-1)! - music.beats[0]) / (music.beats.length - 1) : manner.beat
  const step = pace < manner.beat * 0.62 ? pace * 2 : pace

  const videos = files.filter(f => f.kind === 'video')
  const longest = videos.reduce((n, v) => n + Math.max(0, v.duration - (v.duration > 2 ? 2 * EDGE : 0)), 0) * 0.9 + kept.length * manner.photo
  const total = Math.max(1, Math.min(wish.seconds, longest))
  const average = mean(manner.pattern) * step
  let count = Math.max(1, Math.round(total / average))
  const room = kept.length + videos.reduce((n, v) => n + Math.max(1, Math.floor(v.duration / (average * 1.35))), 0)
  count = Math.min(count, Math.max(1, room))
  // Fewer moments than shots: every shot lasts longer.
  const turn = Math.floor(random() * manner.pattern.length)
  const pattern = Array.from({ length: count }, (_, i) => (i ? manner.pattern[(i + turn) % manner.pattern.length] : manner.pattern[0]))
  const stretch = total / (pattern.reduce((n, v) => n + v, 0) * step)
  const times = [0]
  for (const beats of pattern) times.push(times.at(-1)! + Math.max(1, Math.round(beats * Math.max(stretch, 0.5))) * step)
  const scale = total / times.at(-1)!
  // The rhythm is kept while it fits; the last shot takes up the difference.
  const ends = times.map(t => (Math.abs(scale - 1) < 0.3 ? t : Math.round((t * scale) / step) * step)).filter((t, i, all) => t < total - 0.4 * step || i === all.length - 1)
  ends[ends.length - 1] = total
  const cuts = [...new Set(ends.map(t => snapToFrame(t, FPS)))].filter((t, i, all) => !i || t - all[i - 1] > 0.2)
  const lengths = cuts.slice(1).map((t, i) => t - cuts[i])

  // Every file offers its best moments; each further one of the same file counts less, so that all files get a turn.
  const usual = mean(lengths)
  const offers = [
    ...kept.map((p): Moment => ({ mediaId: p.id, kind: 'image', from: 0, to: 0, score: values.get(p.id)![0] + 0.15 + 0.1 * random() })),
    ...videos.flatMap(v => moments(v, looks.get(v.id)!, usual, values.get(v.id)!, (a, b) => loudness(v.id, a, b), random).map((m, k) => ({ ...m, score: m.score * 0.86 ** k + (k ? 0 : 0.25) }))),
  ]
  const good = offers.filter(o => o.score > 0.3)
  const left = (good.length >= Math.min(lengths.length, 3) ? good : offers).toSorted((a, b) => b.score - a.score)
  const chosen: Moment[] = []
  // A scene that is in the video already has to be much better to come again from another file.
  const fresh = (m: Moment) => {
    const seen = Math.max(0, ...[...new Set(chosen.map(c => c.mediaId))].filter(id => id !== m.mediaId).map(id => sameScene(looks.get(id)!, looks.get(m.mediaId)!)))
    return m.score - 0.6 * clamp((seen - 0.6) / 0.3, 0, 1)
  }
  while (left.length && chosen.length < lengths.length) {
    const best = left.reduce((n, m, i) => (fresh(m) > fresh(left[n]) ? i : n), 0)
    chosen.push(...left.splice(best, 1))
  }
  const place = (id: string) => wish.files.indexOf(id)
  const ofFile = (m: Moment) => chosen.filter(c => c.mediaId === m.mediaId).toSorted((a, b) => a.from - b.from)
  // A mixed montage goes through all files at once, a calm one tells them one after another.
  const order = manner.mix && files.length > 1
    ? chosen.toSorted((a, b) => { const [x, y] = [a, b].map(m => { const own = ofFile(m); return own.length > 1 ? (own.indexOf(m) + 0.5) / own.length : (place(m.mediaId) + 0.5) / wish.files.length }); return x - y || place(a.mediaId) - place(b.mediaId) })
    : chosen.toSorted((a, b) => place(a.mediaId) - place(b.mediaId) || a.from - b.from)
  if (manner.motion > 0 && order.length > 3) {
    // The strongest shot opens the video: the first second decides whether it is watched.
    const best = order.reduce((n, m, i) => (m.kind === 'video' && m.score > (order[n].kind === 'video' ? order[n].score : 0) ? i : n), 0)
    order.unshift(...order.splice(best, 1))
  }
  // Too few moments: the shots there are share the time.
  while (order.length && order.length < lengths.length) {
    const short = lengths.indexOf(Math.min(...lengths))
    const next = short ? short - 1 : 1
    lengths[next] += lengths[short]
    lengths.splice(short, 1)
  }
  // The first cut falls on the beginning of the full part.
  const lead = music ? (music.beats.findLast(b => b <= music.main - lengths[0] + 0.05) ?? music.beats[0] ?? 0) : 0
  return { order, lengths, lead, files }
}

function fast(input: AutoInput): Track[] {
  const { wish, music } = input
  const { tracks, end, lead } = lively(input, dice(wish.seed * 7919 + 7))
  if (wish.title.trim() && end > 1) tracks.unshift({ id: uid(), kind: 'text', name: 'Текст', ...blank, clips: [titleOf(input, Math.min(2.2, end * 0.4), 'dynamic')] })
  return [...tracks, musicTrack(music, lead, end, 0.6)]
}

function wordless(input: AutoInput, style: 'warm' | 'cinema'): Track[] {
  const { wish, media, music } = input
  const manner = MANNERS[style]
  const random = dice(wish.seed * 7919 + style.length)
  const { order, lengths, lead } = shots(input, manner, random)
  const frame = frameOf(wish.aspect)
  const clips: MediaClip[] = []
  let start = 0
  order.forEach((moment, i) => {
    const file = media.find(m => m.id === moment.mediaId)!
    const duration = lengths[i]
    if (moment.kind === 'image') {
      const [clip] = photoShow([file], { start, fps: FPS, frame, seconds: duration, motion: true, transition: 'none' })
      // photoShow starts every show with the same movement.
      const back = i % 2 && clip.keys?.scale ? { ...clip.keys, scale: clip.keys.scale.map((k, n, all) => ({ ...k, v: all[all.length - 1 - n].v })) } : clip.keys
      clips.push({ ...clip, duration, keys: back, color: manner.grade })
    } else {
      // Half speed is smooth only when the camera took enough frames.
      const speed = style === 'cinema' && file.fps >= 48 && random() < 0.75 ? 0.5 : 1
      const need = duration * speed
      const own = order.filter(m => m !== moment && m.mediaId === moment.mediaId)
      const low = Math.max(0, ...own.filter(m => m.to <= moment.from + 1e-6).map(m => m.to))
      const high = Math.min(file.duration, ...own.filter(m => m.from >= moment.to - 1e-6).map(m => m.from))
      const middle = (moment.from + moment.to) / 2
      const offset = clamp(middle - need / 2, 0, Math.max(0, file.duration - need))
      let clip = newClip(file.id, 'video', start, duration, {
        offset: high - low >= need ? clamp(offset, low, high - need) : offset, speed, volume: music ? manner.volume : 1, color: manner.grade,
        fit: Math.max(file.width / file.height / frame, (frame * file.height) / file.width) > 1.9 ? 'contain' : 'cover',
      })
      // A file shorter than the shot is slowed down a little instead of freezing at its end.
      if (file.duration < need) clip = { ...clip, offset: 0, speed: Math.max(0.5, file.duration / duration) }
      clips.push(clip)
    }
    start += duration
  })
  // Joins
  clips.forEach((clip, i) => {
    if (!i) return
    const shorter = Math.min(clip.duration, clips[i - 1].duration)
    const join = (type: Transition['type'], duration: number): Transition => ({ type, duration: Math.min(duration, shorter * 0.6), direction: (['left', 'up', 'right', 'down'] as const)[i % 4] })
    if (style === 'warm') clip.transition = join('dissolve', 0.6)
    else clip.transition = join(i % 5 === 4 ? 'black' : 'dissolve', 0.9)
  })
  const end = clips.length ? clipEnd(clips.at(-1)!) : 0
  if (clips.length) {
    clips[0].fadeIn = style === 'cinema' ? 0.9 : 0
    clips.at(-1)!.fadeOut = 0.9
  }
  const tracks: Track[] = [{ id: uid(), kind: 'video', name: 'Видео', ...blank, clips }]
  if (wish.title.trim() && end > 1) tracks.unshift({ id: uid(), kind: 'text', name: 'Текст', ...blank, clips: [titleOf(input, Math.min(3.4, end * 0.4), style)] })
  tracks.push(musicTrack(music, lead, end, 2))
  return tracks
}

function titleOf({ wish, title }: AutoInput, duration: number, style: AutoStyle): TextClip {
  const start = style === 'cinema' ? 0.5 : 0.15
  // Not over the face of somebody who talks to the camera.
  const y = style === 'warm' ? -0.27 : style === 'story' ? 0.06 : 0
  return { id: uid(), type: 'text', text: wish.title.trim(), style: title, start: snapToFrame(start, FPS), duration: snapToFrame(duration, FPS), fadeIn: 0, fadeOut: 0.3, transform: { ...transform(), y } }
}
function musicTrack(music: AutoMusic | null, lead: number, end: number, fade: number, extra: Partial<MediaClip> = {}): Track {
  const clips: Clip[] = []
  if (music) {
    // A short song starts again from its full part, after a whole number of bars: the beat goes on over the joint.
    const pace = music.beats.length > 8 ? (music.beats.at(-1)! - music.beats[0]) / (music.beats.length - 1) : 0
    const main = music.beats.find(b => b >= music.main - 0.1) ?? 0
    const bars = pace ? Math.floor((music.duration + 0.05 - main) / (4 * pace)) : 0
    const last = bars ? main + bars * 4 * pace : music.duration
    for (let t = 0, from = lead; t < end - 0.2 && clips.length < 40; from = main) {
      const rest = music.duration - from >= end - t
      const duration = rest ? end - t : last - from
      if (duration < 0.5) break
      clips.push(newClip(music.mediaId, 'audio', t, duration, { offset: from, fadeIn: t ? 0.01 : 0, fadeOut: rest ? Math.min(fade, duration / 3) : 0.01, fit: 'contain', ...extra }))
      t += duration
    }
  }
  return { id: uid(), kind: 'audio', name: 'Звук', ...blank, clips }
}

/** Sentences of one file: they end with a full stop or a long pause. */
export function sentences(words: Word[]): Word[][] {
  const out: Word[][] = [[]]
  words.forEach((w, i) => {
    out.at(-1)!.push(w)
    const next = words[i + 1]
    if (next && (/[.!?…]$/.test(w.text) || next.start - w.end > 1.2 || out.at(-1)!.length > 40)) out.push([])
  })
  return out.filter(s => s.length)
}

const talks = (words: Word[] | undefined): words is Word[] => (words?.length ?? 0) >= 6
/** True when somebody says enough in the files for a story. */
export const hasStory = (files: string[], wordsOf: WordsOf) => files.some(id => talks(wordsOf(id)))

/** Whole sentences without pauses and filler words, with captions, and with the silent files shown over them. */
function story(input: AutoInput): Track[] {
  const { wish, media, looks, music, wordsOf } = input
  const random = dice(wish.seed * 104729)
  const talking = wish.files.flatMap(id => media.find(m => m.id === id && m.kind === 'video' && talks(wordsOf(id))) ?? [])
  const parts = talking.map(m => sentences(wordsOf(m.id)!))
  // The time a sentence takes once the pauses are gone.
  const taken = (s: Word[]) => s.reduce((n, w, i) => n + (w.end - w.start) + (i ? Math.min(0.24, Math.max(0, w.start - s[i - 1].end)) : 0.24), 0)
  const need = parts.map(p => p.reduce((n, s) => n + taken(s), 0))
  // Every speaker gets a fair part of the time; what a short one leaves goes to the others.
  const share = need.map(() => 0)
  let left = wish.seconds
  need.map((_, i) => i).toSorted((a, b) => need[a] - need[b]).forEach((i, k) => {
    share[i] = Math.min(need[i], left / (need.length - k))
    left -= share[i]
  })
  const clips: MediaClip[] = []
  let start = 0
  talking.forEach((file, i) => {
    const all = parts[i]
    // Another version begins with another sentence, but never so late that the time stays empty.
    const lateStarts = all.findLastIndex((_, k) => all.slice(k).reduce((n, s) => n + taken(s), 0) >= share[i] * 0.95)
    const first = wish.seed && lateStarts > 0 ? Math.floor(random() * (lateStarts + 1)) : 0
    let time = 0
    let last = first
    for (let k = first; k < all.length; k++) {
      const more = taken(all[k])
      if (k > first && time + more > share[i] + 1.2) break
      time += more
      last = k
    }
    const from = Math.max(0, all[first][0].start - 0.15)
    const to = Math.min(file.duration, all[last].at(-1)!.end + 0.3)
    clips.push(newClip(file.id, 'video', start, snapToFrame(to - from, FPS), { offset: from }))
    start = clipEnd(clips.at(-1)!)
  })
  let project = { id: '', name: '', aspect: wish.aspect, fps: FPS, background: '', createdAt: 0, updatedAt: 0, tracks: [{ id: 'speech', kind: 'video', name: 'Видео', ...blank, clips }] } as Project
  const speech = () => project.tracks[0]
  const said = wordsOnTrack(speech(), wordsOf)
  const pauses = findPauses(speech(), said, 0.45)
  const fillers = findFillers(said).filter(f => f.safe).flatMap(f => f.places.map(p => wordRange(said, p[0], p.at(-1)!)))
  project = cutRanges(project, 'speech', [...pauseRanges(pauses), ...fillers])
  // Every second piece is a little closer: the cuts look like another camera.
  const main = { ...punchIn(speech()), id: uid() }
  const end = Math.max(0, ...main.clips.map(clipEnd))

  // Pictures of what is told about, over the voice.
  const frame = frameOf(wish.aspect)
  const silent = wish.files.flatMap(id => media.find(m => m.id === id && m.kind !== 'audio' && !talking.includes(m) && looks.has(id)) ?? [])
  const words = wordsOnTrack(main, wordsOf)
  const starts = sentences(words).map(s => s[0].start).filter(t => t > 2.5 && t < end - 2)
  const over: MediaClip[] = []
  silent.forEach((file, i) => {
    const wanted = 3 + ((end - 5) * (i + 0.5)) / silent.length
    const near = starts.reduce<number | null>((best, t) => (best === null || Math.abs(t - wanted) < Math.abs(best - wanted) ? t : best), null)
    const t = snapToFrame(near !== null && Math.abs(near - wanted) < 2 ? near : wanted, FPS)
    const duration = Math.min(file.kind === 'image' ? 2.6 : Math.min(3, file.duration), end - 1 - t)
    if (duration < 1 || over.some(c => t < clipEnd(c) + 1.2 && c.start < t + duration + 1.2)) return
    if (file.kind === 'image') return void over.push({ ...photoShow([file], { start: t, fps: FPS, frame, seconds: duration, motion: true, transition: 'none' })[0], duration, fit: 'cover', fadeIn: 0.2, fadeOut: 0.2 })
    const look = looks.get(file.id)!
    const [best] = moments(file, look, duration, worth(look, 0.2, at(look.sharp, 0.7)), () => 0, random)
    over.push(newClip(file.id, 'video', t, duration, { offset: best?.from ?? 0, volume: 0, fadeIn: 0.2, fadeOut: 0.2 }))
  })
  const texts: TextClip[] = captionTimings(groupWords(words, 4, 36)).map(c => ({ ...c, id: uid(), type: 'text', style: input.captions, transform: { ...transform(), y: 0.3 }, fadeIn: 0, fadeOut: 0, duration: Math.min(c.duration, end - c.start) }))
  const tracks: Track[] = [{ id: uid(), kind: 'text', name: 'Субтитры', captions: true, ...blank, clips: sortClips(texts) }]
  if (wish.title.trim()) tracks.unshift({ id: uid(), kind: 'text', name: 'Текст', ...blank, clips: [titleOf(input, Math.min(2.6, end * 0.4), 'story')] })
  if (over.length) tracks.push({ id: uid(), kind: 'video', name: 'Видео', ...blank, clips: sortClips(over) })
  tracks.push(main, musicTrack(music, music?.main ?? 0, end, 2, { duck: 0.25, volume: 0.5 }))
  return tracks
}

/** The tracks of the finished video. Empty when the files give nothing to show. */
export function autoEdit(input: AutoInput): Track[] {
  const style = input.wish.style
  return style === 'story' ? (hasStory(input.wish.files, input.wordsOf) ? story(input) : wordless(input, 'warm')) : style === 'dynamic' ? fast(input) : wordless(input, style)
}
