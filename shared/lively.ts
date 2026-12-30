// The lively style of the automatic edit: short shots on the beat, with set pieces between them.
// No trick comes back until all the others had their turn, and a photo that returns is shown in another way.
import { alike, FPS, moments, newClip, rush, sameScene, worth, type AutoInput, type Moment } from './auto.ts'
import { bright, BUSY, GRADE, photoShot, PIECES, punches, setPiece, suits, VIEWS, type Piece, type Shown, type Slot, type View } from './moves.ts'
import { clamp, snapToFrame, sourceEnd, uid } from './timeline.ts'
import type { Clip, MediaClip, Track, Transition } from './types.ts'

/** Beats before the full part of the music, and beats of the shots there: faster and faster. */
const BEFORE = [2, 2, 1, 1, 1, 1]
/** Eight bars of four beats. A piece takes its own number of beats, shots fill the rest of its bar. */
const PHRASE: (number[] | 'piece')[] = [[2, 2], 'piece', [2, 1, 1], 'piece', [1, 1, 2], [4], 'piece', [1, 1, 1, 1]]
/** Seconds one photo can carry before it gets boring. */
const PHOTO = 3.6
const JOINS: Transition['type'][] = ['slide', 'zoom', 'wipe', 'blur', 'circle']

interface Item extends Shown {
  score: number
  uses: number
  /** Number of the slot that showed it last. */
  last: number
  views: Set<View>
  offers: Moment[]
  taken: MediaClip[]
}

const mean = (list: number[]) => list.reduce((n, v) => n + v, 0) / (list.length || 1)

/** Deals out a list in random order. Nothing comes twice before the rest has been dealt, except what has to wait for a fitting moment. */
function dealer<T>(list: T[], random: () => number) {
  let deck: T[] = []
  let last: T | undefined
  return (fits: (one: T) => boolean = () => true) => {
    let place = deck.findIndex(one => one !== last && fits(one))
    if (place < 0) {
      deck.push(...list.map(one => ({ one, r: random() })).sort((a, b) => a.r - b.r).map(d => d.one))
      place = Math.max(0, deck.findIndex(one => one !== last && fits(one)))
    }
    ;[last] = deck.splice(place, 1)
    return last
  }
}

export function lively(input: AutoInput, random: () => number): { tracks: Track[]; end: number; lead: number } {
  const { wish, media, looks, music, loudness } = input
  const frame = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5 }[wish.aspect]
  const files = wish.files.flatMap(id => media.find(m => m.id === id && m.kind !== 'audio' && looks.has(id)) ?? [])

  // Beats of the timeline. Slow music is cut twice per beat, very fast music on every second one.
  let beats = music && music.beats.length > 8 ? music.beats : Array.from({ length: 400 }, (_, i) => i * 0.47)
  const pace = (beats.at(-1)! - beats[0]) / (beats.length - 1)
  if (pace > 0.6) beats = beats.flatMap((b, i) => (i + 1 < beats.length ? [b, (b + beats[i + 1]) / 2] : [b]))
  else if (pace < 0.34) beats = beats.filter((_, i) => i % 2 === 0)
  const step = (beats.at(-1)! - beats[0]) / (beats.length - 1)
  const drop = Math.max(0, beats.findLastIndex(b => b <= (music?.main ?? 0) + 0.1))
  const before = !music ? [] : wish.seconds <= 15 ? BEFORE.slice(2) : BEFORE
  const intro = before.reduce((n, b) => n + b, 0)
  const first = drop >= intro ? drop - intro : drop
  const lead = music ? beats[first] : 0
  const at = (n: number) => {
    const low = beats[first + Math.floor(n)] ?? beats.at(-1)! + (first + Math.floor(n) - beats.length + 1) * step
    return low + (n % 1) * step - beats[first]
  }

  // What there is to show
  const sharpness = files.flatMap(f => looks.get(f.id)!.sharp).toSorted((a, b) => a - b).at(Math.floor(files.length * 0.7)) ?? 1
  const values = new Map(files.map(f => [f.id, worth(looks.get(f.id)!, 1, sharpness)]))
  const items = files.map((file): Item => {
    const look = looks.get(file.id)!
    const own = values.get(file.id)!
    const offers = file.kind === 'video' ? moments(file, look, step * 2, own, (a, b) => loudness(file.id, a, b), random) : []
    return { file, look, score: file.kind === 'image' ? own[0] + 0.15 : (offers[0]?.score ?? 0) + 0.2, uses: 0, last: -99, views: new Set(), offers, taken: [] }
  })
  const best = items.toSorted((a, b) => b.score - a.score)
  const fresh = best.filter((p, i) => p.file.kind === 'video' || !best.slice(0, i).some(q => q.file.kind === 'image' && alike(q.look.hash, p.look.hash)))
  // A video is worth more than its score: it is the only thing here that really moves.
  const good = fresh.filter(i => i.score > (i.file.kind === 'video' ? 0.3 : 0.45))
  const pool = good.length >= Math.min(3, fresh.length) ? good : fresh
  const photos = pool.filter(i => i.file.kind === 'image').length
  const enough = pool.reduce((n, i) => n + (i.file.kind === 'image' ? PHOTO : i.file.duration * 0.9), 0)
  const total = snapToFrame(Math.max(1, Math.min(wish.seconds, enough)), FPS)

  // The rhythm: plain shots, set pieces, and once in a phrase a long calm shot, so that the quick ones feel quick.
  const nextPiece = dealer(Object.keys(PIECES) as Piece[], random)
  const slots: (Slot & { piece?: Piece; beats: number })[] = []
  let beat = 0
  const slot = (beats: number, piece?: Piece) => {
    const [from, to] = [at(beat), at(beat + beats)].map(t => snapToFrame(t, FPS))
    if (from < total) slots.push({ from, to: Math.min(to, total), step, beats, hits: Array.from({ length: Math.ceil(beats) }, (_, i) => at(beat + i) - from), piece: to <= total + 0.02 ? piece : undefined })
    beat += beats
  }
  if (first + intro === drop) for (const beats of before) slot(beats)
  const ownPiece = (wanted?: Piece) => {
    const piece = wanted ?? nextPiece(p => PIECES[p].photos <= photos)
    slot(PIECES[piece].beats, piece)
    const rest = 4 - PIECES[piece].beats
    if (rest === 2 && random() < 0.5) [1, 1].forEach(b => slot(b))
    else if (rest) slot(rest)
  }
  if (music && photos >= 4) ownPiece('flicker')
  while (at(beat) < total) {
    const turn = Math.floor(random() * PHRASE.length)
    for (const bar of PHRASE.map((_, i) => PHRASE[(i + turn) % PHRASE.length])) {
      if (bar !== 'piece') bar.forEach(b => slot(b))
      else if (photos) ownPiece()
      else [1, 1, 2].forEach(b => slot(b))
    }
  }
  // The last picture stays a little longer than a beat.
  while (slots.length > 1 && slots.at(-1)!.to - slots.at(-1)!.from < 1.5 * step) {
    const short = slots.pop()!
    Object.assign(slots.at(-1)!, { to: short.to, piece: undefined, beats: slots.at(-1)!.beats + short.beats })
  }

  // Everybody gets a turn: what was shown often or a moment ago has to wait.
  const pick = (n: number, wanted: 'photo' | 'video' | 'any', without: Item[] = []) => {
    // Only the best pictures are good enough to stay for long or to end the video.
    const strict = (slots[n].beats > 2.5 && !slots[n].piece) || n === slots.length - 1 ? 2.5 : 1
    const previous = items.find(i => i.last === n - 1)
    const rate = (i: Item) => i.score * strict - i.uses * 0.6 - (n - i.last < 6 ? 1.6 / (n - i.last || 0.5) : 0) - (previous && previous !== i ? 0.35 * sameScene(previous.look, i.look) : 0) - (i.file.kind === 'video' && !i.offers.length ? 5 : 0)
    const free = pool.filter(i => !without.includes(i) && (wanted === 'any' || i.file.kind === (wanted === 'photo' ? 'image' : 'video')))
    const chosen = (free.length ? free : pool).map(i => ({ i, r: rate(i) + random() * 0.25 })).reduce((a, b) => (b.r > a.r ? b : a)).i
    chosen.last = n
    return chosen
  }

  // The two that suit almost everything may come back sooner than the rest.
  const nextView = dealer<View>([...VIEWS, 'punch', 'near'], random)
  const photo = (item: Item, s: Slot & { beats: number }): [MediaClip, View] => {
    const fits = (v: View) => suits(v, item, frame, s.beats) && (s.beats < 4 || v === 'float' || v === 'pass' || v === 'rise')
    const all = VIEWS.every(v => !fits(v) || item.views.has(v))
    const view = nextView(v => fits(v) && (all || !item.views.has(v)))
    item.views.add(view)
    return [photoShot(item, frame, s, view, random), view]
  }

  let films = 0
  const film = (item: Item, { from, to, hits }: Slot): MediaClip | null => {
    const { file, look } = item
    const duration = to - from
    const busy = (a: number, b: number) => item.taken.some(c => a < sourceEnd(c) - 0.02 && c.offset < b - 0.02)
    while (item.offers.length) {
      const { from: moment } = item.offers.shift()!
      const offset = clamp(moment, 0, Math.max(0, file.duration - duration))
      if (file.duration < duration || busy(offset, offset + duration)) continue
      const limit = Math.min(file.duration, ...item.taken.filter(c => c.offset >= offset + duration - 0.02).map(c => c.offset))
      const light = mean(look.light.slice(Math.floor(offset / look.step), Math.ceil((offset + duration) / look.step)))
      let clip = newClip(file.id, 'video', from, duration, { offset, volume: music ? 0 : 1, color: bright(light) })
      // A video moves by itself: only every third one gets a punch, some rush.
      const way = films++ % 3
      clip.keys = { scale: way === 0 ? punches(duration, 1.25, 1.02, 1.08, hits) : [{ t: 0, v: way === 1 ? 1.02 : 1.14, ease: 'linear' }, { t: duration, v: way === 1 ? 1.12 : 1.02, ease: 'linear' }] }
      if (way !== 0 && duration > 1.6 * step) clip = rush(clip, limit)
      item.taken.push(clip)
      return clip
    }
    return null
  }

  // Videos get a fair share of the time, in the longer shots: a movement cut to half a second looks like a photo.
  const footage = pool.reduce((n, i) => n + (i.file.kind === 'video' ? Math.min(i.file.duration * 0.8, 20) : 0), 0)
  const share = footage ? clamp(footage / (footage + photos), 0.3, 0.75) : 0
  const goal = Math.min(footage, total * share)
  let filmed = 0
  const filmHere = (s: Slot & { beats: number }) => s.beats >= 2 && filmed < goal * Math.min(1, (s.to / total) * 1.15) && pool.some(i => i.file.kind === 'video' && i.offers.length)

  const full = snapToFrame(at(intro), FPS)
  const clips: MediaClip[] = []
  /** Clips that a transition may lead into. */
  const open = new Set<MediaClip>()
  const over: Clip[][] = []
  slots.forEach((s, n) => {
    if (n === 0) {
      // The best picture opens the video: the first second decides whether it is watched.
      const top = pool.reduce((a, b) => (b.score > a.score ? b : a))
      for (const i of items) if (i !== top) i.last = 0
    }
    if (s.piece) {
      const chosen: Item[] = []
      for (let k = 0; k < PIECES[s.piece].photos; k++) chosen.push(pick(n, 'photo', chosen))
      chosen.forEach((item, k) => (item.uses += chosen.length > 4 && k === 0 ? 0.3 : 0.8))
      const made = setPiece(s.piece, chosen, frame, s, random)
      clips.push(...made.main)
      made.over.forEach((clip, k) => (over[k] ??= []).push(clip))
      return
    }
    // A moment of a video needs a second or two to be seen, so it takes the next plain shot as well. The flash of the music keeps its cut.
    const next = slots[n + 1]
    if (n && filmHere(s) && next && !next.piece && s.beats + next.beats <= 4 && Math.abs(s.to - full) > 0.02 && random() < 0.75) {
      s.hits.push(...next.hits.map(h => h + next.from - s.from))
      Object.assign(s, { to: next.to, beats: s.beats + next.beats })
      slots.splice(n + 1, 1)
    }
    let item = pick(n, n && n < slots.length - 1 && filmHere(s) ? 'video' : n && footage && photos && s.beats < 2 ? 'photo' : 'any')
    let clip = item.file.kind === 'video' ? film(item, s) : null
    if (clip) filmed += clip.duration
    if (!clip && item.file.kind === 'video' && pool.some(i => i.file.kind === 'image')) item = pick(n, 'photo')
    if (n === 0) for (const i of items) if (i !== item) i.last = -99
    item.uses++
    if (clip) open.add(clip)
    else if (item.file.kind === 'image') {
      const [shot, view] = photo(item, s)
      clip = shot
      if (!BUSY.includes(view)) open.add(clip)
    } else {
      // The video has nothing new to offer: one of its moments again, closer.
      const offset = clamp(random() * item.file.duration, 0, Math.max(0, item.file.duration - (s.to - s.from)))
      clip = newClip(item.file.id, 'video', s.from, s.to - s.from, { offset, volume: music ? 0 : 1, color: GRADE, keys: { scale: punches(s.to - s.from, 1.35, 1.2, 1.25, s.hits) } })
    }
    clips.push(clip)
  })

  // Cuts are mostly hard. The full part of the music comes with a flash, some shots with a push.
  const nextJoin = dealer(JOINS, random)
  clips.forEach((clip, i) => {
    if (!i) return
    const shorter = Math.min(clip.duration, clips[i - 1].duration)
    if (music && intro && Math.abs(clip.start - full) < 0.02) clip.transition = { type: 'white', duration: 0.2, direction: 'up' }
    else if (open.has(clip) && open.has(clips[i - 1]) && shorter > 0.35 && random() < 0.6) {
      clip.transition = { type: nextJoin(), duration: Math.min(0.26, shorter * 0.5), direction: (['left', 'up', 'right', 'down'] as const)[Math.floor(random() * 4)] }
    }
  })
  clips.at(-1)!.fadeOut = Math.min(0.35, clips.at(-1)!.duration / 3)
  const blank = { muted: false, hidden: false }
  // The first track is the highest one, and a later picture lies on the earlier ones.
  const upper = over.toReversed().map((list): Track => ({ id: uid(), kind: 'video', name: 'Видео', ...blank, clips: list }))
  return { tracks: [...upper, { id: uid(), kind: 'video', name: 'Видео', ...blank, clips }], end: total, lead }
}
