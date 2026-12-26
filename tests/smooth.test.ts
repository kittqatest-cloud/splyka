import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_FPS, smoothPlan } from '../shared/smooth.ts'
import type { MediaClip } from '../shared/types.ts'

const clip = (more: Partial<MediaClip>) => ({
  id: 'a', type: 'media', kind: 'video', mediaId: 'm', start: 0, duration: 4, offset: 1, speed: 1, volume: 1, fit: 'contain', flipX: false,
  fadeIn: 0, fadeOut: 0, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, ...more,
}) as MediaClip
const file = { fps: 24, duration: 20 }

test('a clip with enough frames needs no new ones', () => {
  assert.equal(smoothPlan(clip({}), file, 24), null)
  assert.equal(smoothPlan(clip({ speed: 2 }), file, 30), null)
  assert.equal(smoothPlan(clip({ speed: 0.25 }), { fps: 120, duration: 20 }, 30), null)
  assert.equal(smoothPlan(clip({ kind: 'image', speed: 0.5 }), file, 30), null)
})

test('a slowed clip gets one frame of the file for every frame of the project', () => {
  const plan = smoothPlan(clip({ speed: 0.5 }), file, 30)!
  assert.equal(plan.fps, 60)
  assert.ok(Math.abs(plan.from * 24 - Math.round(plan.from * 24)) < 1e-6, 'starts on a frame of the file')
  assert.ok(plan.from <= 0.7 + 1e-6 && plan.from > 0.65)
  assert.ok(Math.abs(plan.to - 3.3) < 1e-6)
  assert.deepEqual(plan.slow, [[plan.from, plan.to]])
})

test('the copy stays inside the file and under the limit', () => {
  const plan = smoothPlan(clip({ offset: 0.1, speed: 0.1, duration: 9 }), { fps: 30, duration: 1.05 }, 30)!
  assert.equal(plan.from, 0)
  assert.equal(plan.to, 1.05)
  assert.equal(plan.fps, MAX_FPS)
})

test('with a curve new frames are drawn only where the clip is slow', () => {
  const curve = [{ s: 0, v: 2 }, { s: 4, v: 2 }, { s: 5, v: 0.5 }, { s: 6, v: 0.5 }, { s: 7, v: 2 }, { s: 12, v: 2 }]
  const plan = smoothPlan(clip({ offset: 0, duration: 7, curve }), { fps: 30, duration: 20 }, 30)!
  assert.equal(plan.fps, 60)
  assert.equal(plan.slow.length, 1)
  const [a, b] = plan.slow[0]
  assert.ok(a > 4.5 && a < 4.8 && b > 6.2 && b < 6.5, `${a} ${b}`)
})
