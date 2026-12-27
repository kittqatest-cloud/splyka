import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  captionTimings, changeSpeed, clipUnder, moveTrack, textBehind, dropKey, fadeLevel, frameSize, freeStart, groupWords, handles, isShown, keyTimes, moveKeys, putKey, retimeWords, rippleDelete,
  setEase, soundLevel, sourceEnd, sourceTime, speedAt, splitClip, timeBetween, toSrt, transitionAt, transitionInto, trimClip, valueAt,
} from '../shared/timeline.ts'
import type { MediaClip, Project, TextClip, Track } from '../shared/types.ts'

const transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }
const media = (id: string, start: number, duration: number, extra: Partial<MediaClip> = {}): MediaClip => ({
  id, type: 'media', kind: 'video', mediaId: 'm', start, duration, offset: 0, speed: 1, volume: 1,
  fit: 'contain', flipX: false, fadeIn: 0, fadeOut: 0, transform, ...extra,
})
const track = (...clips: MediaClip[]): Track => ({ id: 't', kind: 'video', name: '', muted: false, hidden: false, clips })
const word = (text: string, start: number, end: number) => ({ text, start, end })

test('frame sizes are even and follow the short side', () => {
  assert.deepEqual(frameSize('16:9', 2160), { width: 3840, height: 2160 })
  assert.deepEqual(frameSize('9:16', 1080), { width: 1080, height: 1920 })
  assert.deepEqual(frameSize('4:5', 1080), { width: 1080, height: 1350 })
})

test('split keeps the source continuous at any speed', () => {
  const [a, b] = splitClip(media('a', 2, 4, { offset: 10, speed: 2 }), 3) as [MediaClip, MediaClip]
  assert.equal(a.duration, 1)
  assert.equal(b.start, 3)
  assert.equal(b.duration, 3)
  assert.equal(b.offset, 12)
  assert.equal(splitClip(media('a', 2, 4), 2), null)
})

test('split of a caption divides its words', () => {
  const clip = { ...media('c', 1, 2), type: 'text', text: 'one two', words: [word('one', 0, 0.8), word('two', 1.1, 1.9)] } as unknown as TextClip
  const [a, b] = splitClip(clip, 2) as [TextClip, TextClip]
  assert.equal(a.text, 'one')
  assert.equal(b.text, 'two')
  assert.ok(Math.abs(b.words![0].start - 0.1) < 1e-9)
})

test('trim stops at the source start, the source end and the neighbours', () => {
  const clip = media('a', 5, 3, { offset: 1 })
  const left = trimClip(track(clip), clip, 'start', 0, 10) as MediaClip
  assert.equal(left.start, 4)
  assert.equal(left.offset, 0)
  assert.equal(trimClip(track(clip), clip, 'end', 100, 10).duration, 9)
  assert.equal(trimClip(track(clip, media('b', 9, 1)), clip, 'end', 100, 10).duration, 4)
})

test('a dropped clip goes to the closest gap that fits', () => {
  const t = track(media('a', 0, 2), media('b', 3, 2))
  assert.equal(freeStart(t, 2, 1), 2)
  assert.equal(freeStart(t, 2, 2), 5)
  assert.equal(freeStart(t, 3.5, 2, ['b']), 3.5)
})

test('speed keeps the same piece of the source', () => {
  const clip = media('a', 0, 4)
  assert.equal(changeSpeed(track(clip), clip, 2).duration, 2)
  assert.equal(changeSpeed(track(clip, media('b', 5, 1)), clip, 0.5).duration, 5)
})

test('ripple delete closes the hole', () => {
  const t = rippleDelete(track(media('a', 0, 2), media('b', 2, 3), media('c', 6, 1)), ['b'])
  assert.deepEqual(t.clips.map(c => c.start), [0, 3])
})

test('fades are linear', () => {
  const clip = media('a', 1, 4, { fadeIn: 1, fadeOut: 2 })
  assert.equal(fadeLevel(clip, 1.5), 0.5)
  assert.equal(fadeLevel(clip, 2.5), 1)
  assert.equal(fadeLevel(clip, 4), 0.5)
})

test('captions break on sentences, pauses and length, and never overlap', () => {
  const words = [word('Привет.', 0, 0.5), word('Как', 0.6, 0.8), word('дела', 0.8, 1.1), word('сегодня', 2.5, 3), word('у', 3, 3.1), word('вас', 3.1, 3.4)]
  const groups = groupWords(words, 2, 40)
  assert.deepEqual(groups.map(g => g.map(w => w.text).join(' ')), ['Привет.', 'Как дела', 'сегодня у', 'вас'])
  const timed = captionTimings(groups)
  timed.forEach((c, i) => i && assert.ok(timed[i - 1].start + timed[i - 1].duration <= c.start + 1e-9))
})

test('edited captions keep word times', () => {
  const old = [word('превет', 0, 1), word('мир', 1, 2)]
  assert.deepEqual(retimeWords(old, 'привет мир'), [word('привет', 0, 1), word('мир', 1, 2)])
  const more = retimeWords(old, 'о мой мир')
  assert.equal(more.length, 3)
  assert.equal(more[2].end, 2)
})

test('srt', () => {
  const clip = { ...media('c', 61.5, 2), type: 'text', text: 'Да' } as unknown as TextClip
  assert.equal(toSrt([clip]), '1\n00:01:01,500 --> 00:01:03,500\nДа\n')
})

const near = (a: number, b: number, gap = 1e-6) => assert.ok(Math.abs(a - b) < gap, `${a} is not ${b}`)
const curve = [{ s: 2, v: 0.5 }, { s: 4, v: 3 }, { s: 5, v: 3 }, { s: 7, v: 1 }]

test('a speed curve and its inverse agree, and the speed is the slope', () => {
  const clip = media('a', 1, 5, { offset: 1, curve })
  // Sum of small steps against the exact formula.
  let s = 1
  for (let t = 1; t < 5.99995; t += 0.0001) s += speedAt(clip, s) * 0.0001
  near(sourceTime(clip, 6), s, 2e-3)
  for (const t of [1, 1.3, 2.7, 4, 5.9]) near(timeBetween(clip, clip.offset, sourceTime(clip, t)), t - 1)
  near((sourceTime(clip, 3.00001) - sourceTime(clip, 3)) / 0.00001, speedAt(clip, sourceTime(clip, 3)), 1e-3)
})

test('a cut or a trim does not change the motion of the source', () => {
  const clip = media('a', 1, 5, { offset: 1, curve, keys: { x: [{ t: 1, v: 0, ease: 'smooth' }, { t: 4, v: 1, ease: 'linear' }] } })
  const [a, b] = splitClip(clip, 3) as [MediaClip, MediaClip]
  const left = trimClip(track(clip), clip, 'start', 2.5, 20) as MediaClip
  for (const t of [3, 3.5, 4.4, 5.9]) {
    near(sourceTime(b, t), sourceTime(clip, t))
    near(sourceTime(left, t), sourceTime(clip, t))
    near(valueAt(b, 'x', t - b.start), valueAt(clip, 'x', t - clip.start))
    near(valueAt(left, 'x', t - left.start), valueAt(clip, 'x', t - clip.start))
  }
  near(valueAt(a, 'x', 1.7), valueAt(clip, 'x', 1.7))
})

test('a curve keeps the same piece of the source, and keys stay on the same picture', () => {
  const clip = media('a', 0, 8, { keys: { scale: [{ t: 3, v: 2, ease: 'smooth' }] } })
  const next = changeSpeed(track(clip), clip, curve)
  near(sourceEnd(next), 8)
  near(sourceTime(next, next.keys!.scale![0].t), 3)
  near(changeSpeed(track(next), next, 1).duration, 8)
})

test('keys: ease, hold, and the value left after the last one', () => {
  let clip = putKey(putKey(media('a', 0, 4), 'x', 0, 1), 'x', 1, 3)
  near(valueAt(clip, 'x', 0), 0)
  near(valueAt(clip, 'x', 2), 0.5)
  near(valueAt(clip, 'x', 1.5), 0.15625)
  near(valueAt(clip, 'x', 9), 1)
  near(valueAt(setEase(clip, 1, 'linear'), 'x', 1.5), 0.25)
  near(valueAt(setEase(clip, 1, 'hold'), 'x', 2.9), 0)
  assert.deepEqual(keyTimes(moveKeys(clip, 3, 2)), [1, 2])
  clip = dropKey(dropKey(clip, 'x', 1), 'x', 3)
  assert.equal(clip.keys, undefined)
  assert.equal(clip.transform.x, 1)
})

test('a transition needs touching clips and never takes more than half of one', () => {
  const change = { type: 'dissolve', duration: 2, direction: 'left' } as const
  const t = track(media('a', 0, 5), media('b', 5, 1, { transition: change }), media('c', 6, 5, { transition: change }))
  assert.deepEqual(handles(t, t.clips[1]), { before: 0.5, after: 0.5 })
  assert.equal(transitionAt(t, 4.4), null)
  near(transitionAt(t, 5)!.progress, 0.5)
  assert.equal(isShown(t, t.clips[0], 5.4), true)
  assert.equal(isShown(t, t.clips[0], 5.6), false)
  assert.equal(transitionInto(track(media('a', 0, 4.9), media('b', 5, 1, { transition: change })), t.clips[1]), null)
  // Equal power: the two halves add up to the full loudness.
  near(soundLevel(t, t.clips[0] as MediaClip, 5.1) ** 2 + soundLevel(t, t.clips[1] as MediaClip, 5.1) ** 2, 1)
})

test('a short word does not hang at the end of a caption', () => {
  const words = 'Уже пять лет, с пятнадцатого года'.split(' ').map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.25 }))
  assert.deepEqual(groupWords(words, 4, 36).map(g => g.map(w => w.text).join(' ')), ['Уже пять лет,', 'с пятнадцатого года'])
})

const titled = () => {
  const text = { id: 'x', type: 'text', text: 'Hi', start: 2, duration: 3, fadeIn: 0, fadeOut: 0, transform } as unknown as TextClip
  const other = { ...text, id: 'y', start: 20 } as TextClip
  return {
    tracks: [
      { ...track(), id: 'texts', kind: 'text', clips: [text, other] },
      { ...track(media('v', 1, 10, { offset: 5, volume: 0.8, fadeIn: 1 })), id: 'video' },
      { ...track(), id: 'music', kind: 'audio' },
    ],
  } as unknown as Project
}

test('a track moves among the pictures and never below the sounds', () => {
  const order = (p: Project) => p.tracks.map(t => t.id).join()
  assert.equal(order(moveTrack(titled(), 'texts', 1)), 'video,texts,music')
  assert.equal(order(moveTrack(titled(), 'texts', 9)), 'video,texts,music')
  assert.equal(order(moveTrack(titled(), 'video', -3)), 'video,texts,music')
  assert.equal(order(moveTrack(titled(), 'music', 0)), 'texts,video,music')
})

test('a title goes behind the person of the clip under it', () => {
  const before = titled()
  assert.equal(clipUnder(before, before.tracks[0].clips[0])?.id, 'v')
  const p = textBehind(before, 'x', ['copy', 'over', 'title'])
  assert.deepEqual(p.tracks.map(t => t.id), ['texts', 'over', 'title', 'video', 'music'])
  const copy = p.tracks[1].clips[0] as MediaClip
  assert.deepEqual([copy.id, copy.start, copy.duration, copy.offset, copy.volume, copy.cutout, copy.fadeIn], ['copy', 2, 3, 6, 0, true, 0])
  assert.deepEqual(p.tracks[0].clips.map(c => c.id), ['y'])
  assert.equal(p.tracks[3].clips[0].duration, 10)
  assert.equal(textBehind(before, 'y', ['a', 'b', 'c']), before)
})
