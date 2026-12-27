import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextStep } from '../shared/guide.ts'
import type { Media, Project } from '../shared/types.ts'

const media = [{ id: 'v', duration: 10 }, { id: 'p', duration: 5 }] as Media[]
const clip = (extra: object = {}) => ({ id: 'c', type: 'media', kind: 'video', mediaId: 'v', start: 0, duration: 10, offset: 0, speed: 1, ...extra })
const project = (video: object[], text: object[] = [], audio: object[] = []) =>
  ({ tracks: [{ kind: 'text', clips: text }, { kind: 'video', clips: video }, { kind: 'audio', clips: audio }] }) as unknown as Project

test('the next step follows the state of the project', () => {
  assert.equal(nextStep(project([]), media), 'add')
  assert.equal(nextStep(project([clip()]), media), 'trim')
  assert.equal(nextStep(project([clip({ duration: 6 })]), media), 'text')
  assert.equal(nextStep(project([clip({ duration: 6 })], [{}]), media), 'music')
  assert.equal(nextStep(project([clip({ duration: 6 })], [{}], [{}]), media), 'export')
})

test('a clip counts as cut by its place in the file, not by its length on the timeline', () => {
  assert.equal(nextStep(project([clip({ duration: 5, speed: 2 })]), media), 'trim')
  assert.equal(nextStep(project([clip({ duration: 20, speed: 0.5 })]), media), 'trim')
  assert.equal(nextStep(project([clip({ offset: 2, duration: 8 })]), media), 'text')
})

test('photos have nothing to cut, and skipped steps stay skipped', () => {
  assert.equal(nextStep(project([clip({ kind: 'image', mediaId: 'p', duration: 5 })]), media), 'text')
  assert.equal(nextStep(project([clip()]), media, ['trim', 'text']), 'music')
  assert.equal(nextStep(project([clip()]), media, ['trim', 'text', 'music', 'export']), null)
  assert.equal(nextStep(project([]), media, ['add']), 'add')
})
