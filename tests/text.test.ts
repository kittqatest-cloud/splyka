import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findBeats } from '../shared/beats.ts'
import { duckLevel, speechTimes } from '../shared/duck.ts'
import { cutRanges, findFillers, findPauses, pauseRanges, punchIn, tidy, wordRange, wordsOnTrack } from '../shared/speech.ts'
import { clipEnd, sourceEnd } from '../shared/timeline.ts'
import type { MediaClip, Project, TextClip, Word } from '../shared/types.ts'

const transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }
const clip = (id: string, mediaId: string, start: number, duration: number, offset = 0, extra: Partial<MediaClip> = {}): MediaClip =>
  ({ id, type: 'media', kind: 'video', mediaId, start, duration, offset, speed: 1, volume: 1, fit: 'contain', flipX: false, fadeIn: 0, fadeOut: 0, transform, ...extra })
const project = (video: MediaClip[], audio: MediaClip[] = [], text: TextClip[] = []): Project => ({
  id: 'p', name: '', aspect: '16:9', fps: 30, background: '#000000', createdAt: 0, updatedAt: 0,
  tracks: [
    { id: 't', kind: 'text', name: '', muted: false, hidden: false, clips: text },
    { id: 'v', kind: 'video', name: '', muted: false, hidden: false, clips: video },
    { id: 'a', kind: 'audio', name: '', muted: false, hidden: false, clips: audio },
  ],
})
const words: Word[] = [['Ну', 1, 1.3], ['привет', 1.4, 2], ['э', 4, 4.3], ['всем', 4.5, 5], ['всем', 5.1, 5.5], ['друзья', 5.6, 6]].map(([text, start, end]) => ({ text, start, end }) as Word)
const wordsOf = (id: string) => (id === 'talk' ? words : undefined)
const near = (a: number, b: number, e = 0.02) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`)

test('words follow the clips, their trims and their speed', () => {
  const p = project([clip('a', 'talk', 10, 1, 1, { speed: 2 }), clip('b', 'talk', 20, 3, 4)])
  const said = wordsOnTrack(p.tracks[1], wordsOf)
  assert.deepEqual(said.map(w => w.text), ['Ну', 'привет', 'э', 'всем', 'всем', 'друзья'])
  near(said[1].start, 10.2)
  near(said[2].start, 20)
})

test('pauses are found only where somebody speaks', () => {
  const p = project([clip('a', 'talk', 0, 8), clip('b', 'nature', 8, 20)])
  const pauses = findPauses(p.tracks[1], wordsOnTrack(p.tracks[1], wordsOf), 0.6)
  assert.deepEqual(pauses.map(x => [x.start, x.end]), [[0, 1], [2, 4], [6, 8]])
  assert.deepEqual(pauses.map(x => x.before), [0, 2, 6])
})

test('fillers: hesitation and repeats are safe, words are not', () => {
  const found = findFillers(words)
  assert.deepEqual(found.map(f => [f.name, f.safe, f.places]), [['э-э, м-м', true, [[2]]], ['повторы', true, [[3]]], ['ну', false, [[0]]]])
  assert.deepEqual(findFillers([{ text: 'Это' }, { text: 'как' }, { text: 'бы,' }, { text: 'да' }, { text: 'да' }]).map(f => f.places), [[[1, 2]]])
})

test('cutting pauses moves everything and keeps music whole', () => {
  const caption: TextClip = { id: 'c', type: 'text', start: 1.4, duration: 4.1, text: 'привет э всем', style: {} as TextClip['style'], fadeIn: 0, fadeOut: 0, transform,
    words: [{ text: 'привет', start: 0, end: 0.6 }, { text: 'э', start: 2.6, end: 2.9 }, { text: 'всем', start: 3.1, end: 3.6 }] }
  const p = { ...project([clip('a', 'talk', 0, 8), clip('b', 'nature', 8, 4)], [clip('m', 'song', 0, 12, 0, { kind: 'audio' }), ], [caption]), markers: [3, 5, 10] }
  const said = wordsOnTrack(p.tracks[1], wordsOf)
  const next = cutRanges(p, 'v', [...pauseRanges(findPauses(p.tracks[1], said, 0.6)), wordRange(said, 2, 2)])
  const [text, video, sound] = next.tracks.map(t => t.clips)
  const removed = 12 - clipEnd(video.at(-1)!)
  assert.ok(removed > 5 && removed < 5.2, String(removed))
  assert.equal(sound.length, 1)
  near(clipEnd(sound[0]), clipEnd(video.at(-1)!))
  assert.equal((text[0] as TextClip).text, 'привет всем')
  // Clips stand close together and play the source in order.
  for (let i = 1; i < video.length; i++) near(video[i].start, clipEnd(video[i - 1]), 1e-6)
  const after = wordsOnTrack(next.tracks[1], wordsOf)
  assert.deepEqual(after.map(w => w.text), ['Ну', 'привет', 'всем', 'всем', 'друзья'])
  const spoken = (text[0] as TextClip).words!.find(w => w.text === 'всем')!
  near(text[0].start + spoken.start, after[2].start, 0.03)
  assert.equal(next.markers!.length, 2)
})

test('separated sound is cut together with its picture, a locked track is not touched', () => {
  const p = project([clip('a', 'talk', 0, 8)], [clip('s', 'talk', 0, 8, 0, { kind: 'audio' })])
  const next = cutRanges(p, 'v', [[2, 4]])
  assert.equal(next.tracks[2].clips.length, 2)
  near((next.tracks[2].clips[1] as MediaClip).offset, 4)
  const locked = { ...p, tracks: p.tracks.map(t => (t.id === 'a' ? { ...t, locked: true } : t)) }
  assert.equal(cutRanges(locked, 'v', [[2, 4]]).tracks[2], locked.tracks[2])
})

test('a cut that ends a hair inside the next clip does not take that clip away', () => {
  const p = project([clip('a', 'talk', 0, 59.02), clip('b', 'nature', 59.03, 12.5)])
  const next = cutRanges(p, 'v', [[5, 59.03]])
  assert.deepEqual(next.tracks[1].clips.map(c => Number(c.duration.toFixed(1))), [5, 12.5])
})

test('cuts at the edges leave no splinters', () => {
  const p = project([clip('a', 'talk', 0, 4), clip('b', 'talk', 4, 4, 4)])
  const next = cutRanges(p, 'v', [[3, 3.96], [4.03, 5]])
  assert.deepEqual(next.tracks[1].clips.map(c => Number(c.duration.toFixed(2))), [3, 3])
  assert.equal(cutRanges(p, 'v', [[0, 8]]).tracks[1].clips.length, 0)
  assert.deepEqual(tidy([[2, 3], [1, 2.5], [5, 5]], 30), [[1, 3]])
})

test('punch in changes every second piece of a shot', () => {
  const next = punchIn(cutRanges(project([clip('a', 'talk', 0, 8), clip('b', 'nature', 8, 4)]), 'v', [[1, 2], [4, 5]]).tracks[1])
  assert.deepEqual(next.clips.map(c => c.transform.scale), [1, 1.12, 1, 1])
  assert.deepEqual(punchIn(next).clips.map(c => c.transform.scale), [1, 1.12, 1, 1])
})

test('music goes down for the voice and comes back', () => {
  const music = clip('m', 'song', 0, 20, 0, { kind: 'audio', duck: 0.2 })
  const p = project([clip('a', 'talk', 5, 8)], [music])
  const times = speechTimes(p, { words: wordsOf, peaks: () => undefined })
  assert.deepEqual(times.map(t => t.map(v => Number(v.toFixed(1)))), [[6, 7], [9, 11]])
  near(duckLevel(music, times, 2), 1)
  near(duckLevel(music, times, 6.5), 0.2)
  near(duckLevel(music, times, 10), 0.2)
  near(duckLevel(music, times, 15), 1)
  // Without words the loudness decides.
  const peaks = new Uint8Array(400).fill(3)
  peaks.fill(200, 100, 200)
  const heard = speechTimes(p, { words: () => undefined, peaks: () => peaks })
  assert.equal(heard.length, 1)
  near(heard[0][0], 7, 0.05)
  near(heard[0][1], 9, 0.05)
  assert.equal(sourceEnd(music), 20)
})

test('the beat of a song is found', () => {
  const rate = 11025
  for (const bpm of [92, 128]) {
    const sound = new Float32Array(rate * 20)
    for (let i = 0; i < sound.length; i++) sound[i] = 0.05 * Math.sin(i * 0.12)
    const step = 60 / bpm
    for (let b = 0; 2 + b * step < 18; b++) for (let i = 0; i < 1500; i++) sound[Math.round((2 + b * step) * rate) + i] += Math.exp(-i / 250) * Math.sin(i * (b % 2 ? 0.9 : 0.05)) * 0.8
    const { bpm: found, beats } = findBeats(sound, rate)
    near(found, bpm, 1.5)
    near(beats[0], 2, 0.06)
    for (const t of beats) near((t - 2) / step, Math.round((t - 2) / step), 0.12)
  }
})
