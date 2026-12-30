import assert from 'node:assert/strict'
import { test } from 'node:test'
import { alike, autoEdit, moments, sentences, worth, type AutoInput, type AutoStyle } from '../shared/auto.ts'
import { PIECES, setPiece, type Piece } from '../shared/moves.ts'
import { clipEnd, projectDuration, sourceEnd } from '../shared/timeline.ts'
import type { Look, Media, MediaClip, TextStyle, Track, Word } from '../shared/types.ts'

const video = (id: string, duration: number, extra: object = {}) => ({ id, name: id, kind: 'video', status: 'ready', duration, width: 1080, height: 1920, fps: 30, hasAudio: true, ...extra }) as Media
const photo = (id: string, extra: object = {}) => ({ id, name: id, kind: 'image', status: 'ready', duration: 5, width: 4000, height: 3000, fps: 0, hasAudio: false, ...extra }) as Media
const look = (duration: number, good: (t: number) => boolean = () => true, hash = Math.random().toString(2).padEnd(64, '01').slice(2, 66)): Look => {
  const n = Math.max(1, Math.round(duration * 4)), list = (v: (t: number) => number) => Array.from({ length: n }, (_, i) => v(i / 4))
  return { step: 0.25, sharp: list(t => (good(t) ? 1.2 : 0.2)), light: list(() => 0.5), motion: list(() => 0.2), people: list(t => (good(t) ? 0.2 : 0)), x: list(() => 0.5), y: list(() => 0.5), held: list(() => 1), shots: [], colours: list(() => 0).slice(0, 1).concat(Array(63).fill(0)), hash }
}
const beats = (bpm: number, length = 100) => ({ mediaId: 'song', duration: length, main: (16 * 60) / bpm, beats: Array.from({ length: Math.floor((length * bpm) / 60) }, (_, i) => (i * 60) / bpm) })
const text = { font: 'Rubik', size: 0.1, animation: 'none', activeWord: 'none' } as unknown as TextStyle
const input = (style: AutoStyle, seconds: number, media: Media[], looks: [string, Look][], extra: Partial<AutoInput> = {}, wish: object = {}): AutoInput => ({
  wish: { style, seconds, aspect: '9:16', files: media.map(m => m.id), music: 'auto', title: '', seed: 0, ...wish }, media, looks: new Map(looks), music: beats(128), loudness: () => 0, wordsOf: () => undefined, title: text, captions: text, ...extra,
})
const main = (tracks: Track[]) => tracks.findLast(t => t.kind === 'video')!.clips as MediaClip[]
const near = (a: number, b: number, d = 0.1) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`)
const solid = (clips: MediaClip[]) => clips.slice(1).forEach((c, i) => near(c.start, clipEnd(clips[i]), 0.001))

const pile = () => {
  const media = [video('a', 59), video('b', 12.5), video('c', 12.4, { fps: 60 }), ...Array.from({ length: 8 }, (_, i) => photo(`p${i}`))]
  return [media, media.map((m): [string, Look] => [m.id, look(m.kind === 'video' ? m.duration : 0.25)])] as const
}

test('every style gives the length that was asked for, without gaps', () => {
  const [media, looks] = pile()
  for (const style of ['dynamic', 'warm', 'cinema'] as const) for (const seconds of [15, 30, 60]) for (const seed of [0, 1, 2]) {
    const tracks = autoEdit(input(style, seconds, media, [...looks], { music: beats(style === 'cinema' ? 72 : style === 'warm' ? 92 : 128) }, { seed })), clips = main(tracks)
    near(projectDuration({ tracks }), seconds, 0.05)
    solid(clips)
    assert.ok(new Set(clips.map(c => c.mediaId)).size >= 3, 'several files take part')
    for (const c of clips) if (c.kind === 'video') assert.ok(sourceEnd(c) <= media.find(m => m.id === c.mediaId)!.duration + 0.05, `${style} goes over the end of the file`)
    near(clipEnd(tracks.at(-1)!.clips.at(-1)!), seconds, 0.05)
  }
})

test('the cuts of a lively video fall on the beat', () => {
  const [media, looks] = pile()
  const tracks = autoEdit(input('dynamic', 30, media, [...looks])), song = tracks.at(-1)!.clips[0] as MediaClip
  const step = 60 / 128
  for (const c of main(tracks).slice(1)) {
    const t = song.offset + c.start
    // Bursts change the picture twice a beat.
    near(t / step, Math.round((t / step) * 2) / 2, 0.08)
  }
})

test('a lively video from photos alone is quick, moves all the time and shows every photo', () => {
  const media = Array.from({ length: 20 }, (_, i) => photo(`p${i}`)), looks = media.map((m): [string, Look] => [m.id, look(0.25)])
  for (const aspect of ['9:16', '1:1', '4:5', '16:9']) for (const seed of [0, 1, 2]) {
    const tracks = autoEdit(input('dynamic', 30, media, looks, {}, { aspect, seed })), clips = main(tracks)
    assert.ok(clips.length >= 32, `${clips.length} shots in 30 seconds`)
    assert.ok(Math.max(...clips.map(c => c.duration)) < 2.2)
    const all = tracks.flatMap(t => t.clips).filter((c): c is MediaClip => c.type === 'media' && c.kind === 'image')
    for (const c of all) assert.ok(Object.values(c.keys ?? {}).some(k => new Set(k.map(p => p.v)).size > 1), 'nothing stands still')
    assert.equal(new Set(all.map(c => c.mediaId)).size, 20)
    // One photo stays on for several clips only inside a set piece.
    assert.ok(clips.slice(1).filter((c, i) => c.mediaId === clips[i].mediaId).length <= clips.length * 0.25)
    solid(clips)
    for (const t of tracks) t.clips.slice(1).forEach((c, i) => assert.ok(c.start >= clipEnd(t.clips[i]) - 0.001, 'pictures of one track do not overlap'))
    assert.ok(new Set(clips.flatMap(c => c.transition?.type ?? [])).size >= 3)
    for (const c of all.filter(c => c.crop)) assert.ok(Object.values(c.crop!).every(v => v >= 0 && v < 1), JSON.stringify(c.crop))
  }
})

test('a song that is too short goes on from its full part without losing the beat', () => {
  const [media, looks] = pile()
  const step = 60 / 128
  const songs = autoEdit(input('dynamic', 90, [...media, video('d', 60), video('e', 60)], [...looks, ['d', look(60)], ['e', look(60)]], { music: beats(128, 41) })).at(-1)!.clips as MediaClip[]
  assert.ok(songs.length >= 3)
  near(songs[0].duration + songs[1].duration + songs.slice(2).reduce((n, c) => n + c.duration, 0), 90, 0.05)
  // The place in the bar, counted from the very first beat, never jumps.
  for (const c of songs) {
    const shift = (c.start - c.offset - songs[0].start + songs[0].offset) / (4 * step)
    near(shift, Math.round(shift), 0.02)
  }
})

test('blurred stretches and copies of a photo are left out', () => {
  const media = [video('a', 40), photo('p'), photo('q'), photo('r')]
  const same = '01'.repeat(32)
  const looks: [string, Look][] = [['a', look(40, t => t > 20 && t < 32)], ['p', look(0.25, () => true, same)], ['q', look(0.25, () => true, `1${same.slice(1)}`)], ['r', look(0.25, () => false)]]
  const clips = main(autoEdit(input('warm', 15, media, looks, { music: beats(92) })))
  for (const c of clips) if (c.kind === 'video') assert.ok(c.offset > 19 && sourceEnd(c) < 33, `${c.offset} to ${sourceEnd(c)}`)
  assert.equal(clips.filter(c => ['p', 'q'].includes(c.mediaId)).length, 1)
  assert.ok(alike(same, `1${same.slice(1)}`))
})

test('another seed gives another video, the same seed the same one', () => {
  const [media, looks] = pile()
  const made = (seed: number) => JSON.stringify(main(autoEdit(input('dynamic', 30, media, [...looks], {}, { seed }))).map(c => [c.mediaId, c.offset, c.duration]))
  assert.equal(made(1), made(1))
  assert.notEqual(made(1), made(2))
})

test('little material makes a shorter video, not a stretched one', () => {
  const tracks = autoEdit(input('warm', 60, [video('a', 6), photo('p')], [['a', look(6)], ['p', look(0.25)]], { music: beats(92) }))
  const end = projectDuration({ tracks })
  assert.ok(end > 5 && end < 12, String(end))
  assert.ok(projectDuration({ tracks: autoEdit(input('dynamic', 15, [photo('p')], [['p', look(0.25)]])) }) < 4)
})

test('stretches of one file do not overlap and do not cross a change of the shot', () => {
  const l = { ...look(20), shots: [10] }
  const list = moments(video('a', 20), l, 3, worth(l, 0, 1), () => 0, () => 0).filter(m => m.score > 0.4)
  assert.ok(list.length >= 4)
  for (const m of list) {
    assert.ok(m.to <= 10.2 || m.from >= 9.8, `${m.from} to ${m.to}`)
    assert.ok(list.every(n => n === m || n.to <= m.from || n.from >= m.to))
  }
})

const say = (line: string, from: number, pace = 0.4): Word[] => line.split(' ').map((w, i) => ({ text: w, start: from + i * pace, end: from + i * pace + pace * 0.8 }))
test('a story keeps whole sentences, cuts pauses and shows other files over the voice', () => {
  const words = [...say('Сегодня мы поехали на озеро.', 1), ...say('Там было очень красиво и тихо.', 6), ...say('Собака прыгала в воду весь день.', 12), ...say('Вечером мы жарили хлеб на костре.', 18)]
  const media = [video('talk', 24), photo('p')]
  const tracks = autoEdit(input('story', 60, media, [['talk', look(24)], ['p', look(0.25)]], { wordsOf: id => (id === 'talk' ? words : undefined), music: beats(84) }))
  const end = projectDuration({ tracks })
  assert.ok(end > 8 && end < 14, String(end))
  const captions = tracks.find(t => t.captions)!.clips.map(c => (c as { text: string }).text).join(' ')
  assert.equal(captions.split(' ').length, words.length)
  assert.equal(tracks.filter(t => t.kind === 'video').length, 2)
  assert.equal((tracks.at(-1)!.clips[0] as MediaClip).duck, 0.25)
  assert.equal(sentences(words).length, 4)
})

test('a story without a word becomes a calm video', () => {
  const [media, looks] = pile()
  assert.ok(!autoEdit(input('story', 15, media, [...looks])).some(t => t.captions))
})

test('two photos of one scene do not both get in while there is something else', () => {
  const media = ['p', 'q', 'r', 's'].map(id => photo(id))
  const paint = (k: number) => Array.from({ length: 64 }, (_, i) => Number(i === k))
  const looks = media.map((m, i): [string, Look] => [m.id, { ...look(0.25), colours: paint(i < 2 ? 1 : i + 5), sharp: [i < 2 ? 1.3 : 1] }])
  const used = main(autoEdit(input('warm', 8, media, looks, { music: beats(92) }))).map(c => c.mediaId)
  assert.equal(used.length, 3)
  assert.equal(used.filter(id => id === 'p' || id === 'q').length, 1)
})

test('videos among many photos keep a fair share of a lively video and are long enough to be seen moving', () => {
  const media = [video('a', 22), video('b', 12), ...Array.from({ length: 18 }, (_, i) => photo(`p${i}`))]
  const looks = media.map((m): [string, Look] => [m.id, look(m.kind === 'video' ? m.duration : 0.25)])
  for (const seed of [0, 1, 2, 3]) {
    const clips = main(autoEdit(input('dynamic', 30, media, looks, { music: beats(140) }, { seed }))), films = clips.filter(c => c.kind === 'video')
    const time = films.reduce((n, c) => n + c.duration, 0)
    solid(clips)
    assert.ok(time > 9 && time < 22, `${time} seconds of video`)
    assert.ok(films.filter(c => c.duration > 1.2).length >= 4, films.map(c => c.duration.toFixed(2)).join(' '))
    assert.equal(new Set(films.map(c => c.mediaId)).size, 2)
  }
})

test('set pieces fill their time and stay inside it', () => {
  const media = Array.from({ length: 12 }, (_, i) => photo(`p${i}`))
  const shot = (id: string) => ({ file: media[Number(id)], look: look(0.25) })
  const slot = { from: 2, to: 2 + 1.41, step: 0.47, hits: [0, 0.47, 0.94] }
  for (const [name, { photos }] of Object.entries(PIECES)) for (const frame of [9 / 16, 1, 16 / 9]) {
    const { main, over } = setPiece(name as Piece, Array.from({ length: photos }, (_, i) => shot(String(i))), frame, slot, () => 0.4)
    near(main[0].start, 2, 0.001)
    solid(main)
    for (const c of [...main, ...over] as MediaClip[]) {
      assert.ok(c.duration > 0.1 && c.start >= 2 - 0.001 && clipEnd(c) <= slot.to + 0.001, name)
      for (const v of Object.values(c.crop ?? {})) assert.ok(v >= -1e-9 && v < 1, name)
    }
  }
})
