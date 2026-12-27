import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clock, exactClock } from '../shared/clock.ts'

test('time is minutes and seconds, hours only when there are any', () => {
  assert.deepEqual([0, 7.9, 84, 599.99, 3723].map(clock), ['0:00', '0:07', '1:24', '9:59', '1:02:03'])
})

test('the exact time tells every frame apart and carries over', () => {
  assert.equal(exactClock(83.966, ','), '1:23,97')
  assert.equal(exactClock(59.999), '1:00.00')
  for (const fps of [24, 25, 30, 50, 60]) assert.equal(new Set(Array.from({ length: fps * 2 }, (_, i) => exactClock(i / fps))).size, fps * 2)
})
