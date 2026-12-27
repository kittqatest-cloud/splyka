import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canFit, fitProject, shares } from '../shared/fit.ts'
import { clipEnd, projectDuration } from '../shared/timeline.ts'
import type { MediaClip, Project } from '../shared/types.ts'

const transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }
const clip = (id: string, start: number, duration: number, extra: object = {}) =>
  ({ id, type: 'media', kind: 'video', mediaId: id, start, duration, offset: 0, speed: 1, volume: 1, fit: 'contain', flipX: false, fadeIn: 0, fadeOut: 0, transform, ...extra }) as MediaClip
const track = (id: string, kind: string, clips: object[]) => ({ id, kind, name: '', muted: false, hidden: false, clips })
const project = (video: object[], others: object[] = []) => ({ id: 'p', fps: 30, tracks: [...others, track('v', 'video', video)] }) as unknown as Project
// The project that asked for this: 59, 12.5 and 12.4 seconds.
const real = () => project([clip('a', 0, 59.02), clip('b', 59.03, 12.5), clip('c', 71.53, 12.43)])
const near = (a: number, b: number, d = 0.05) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`)

test('short clips stay whole and long ones share the rest', () => {
  assert.deepEqual(shares([590, 125, 124], 600), [351, 125, 124])
  assert.deepEqual(shares([590, 125, 124], 300), [100, 100, 100])
  assert.deepEqual(shares([10, 20], 100), [10, 20])
})

test('the video gets the length that was asked for, without gaps', () => {
  for (const seconds of [15, 30, 60]) {
    const next = fitProject(real(), seconds), clips = next.tracks[0].clips
    near(projectDuration(next), seconds)
    assert.equal(clips.length, 3)
    clips.slice(1).forEach((c, i) => near(c.start, clipEnd(clips[i]), 0.001))
  }
})

test('the part with the most sound stays', () => {
  const loud = (c: MediaClip, from: number, to: number) => (c.id === 'a' ? Math.max(0, Math.min(to, 40) - Math.max(from, 30)) / (to - from) : 0)
  const [a, b] = fitProject(real(), 30, loud).tracks[0].clips as MediaClip[]
  near(a.offset, 30, 0.3)
  near(b.offset, 0)
})

test('titles and music move along, joins stay', () => {
  const transition = { type: 'zoom', duration: 0.4, direction: 'left' }
  const p = project([clip('a', 0, 40), clip('b', 40, 20, { transition })], [track('t', 'text', [{ id: 'x', type: 'text', text: 'Hi', start: 41, duration: 3, fadeIn: 0, fadeOut: 0, transform }]), track('m', 'audio', [clip('m', 0, 90, { kind: 'audio' })])])
  const next = fitProject(p, 30)
  near(projectDuration(next), 30)
  near(next.tracks[0].clips[0].start, 16)
  near(next.tracks[1].clips[0].duration, 30)
  assert.deepEqual((next.tracks[2].clips[1] as MediaClip).transition, transition)
})

test('a video that is short already or has too many clips is left alone', () => {
  const p = project([clip('a', 0, 12)])
  assert.equal(canFit(p, 15), false)
  assert.equal(fitProject(p, 15), p)
  assert.equal(canFit(project(Array.from({ length: 60 }, (_, i) => clip(`c${i}`, i * 2, 2))), 15), false)
})
