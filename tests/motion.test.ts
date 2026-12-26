import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bridge, fit } from '../server/motion.ts'

/** A grid of fields: the background moves by `back`, a large subject in the middle by `subject`. */
const scene = (back: number, subject: number, half: number) => {
  const list = []
  for (let x = -0.45; x <= 0.46; x += 0.05) for (let y = -0.25; y <= 0.26; y += 0.05) {
    const inside = Math.abs(x) < half && Math.abs(y) < 0.2
    list.push({ x, y, dx: inside ? subject : back, dy: 0 })
  }
  return list
}

test('the camera follows the background, not a large subject that stays in the middle', () => {
  const found = fit(scene(-0.02, 0.001, 0.3))!
  assert.ok(Math.abs(found.tx + 0.02) < 1e-3, `${found.tx}`)
})

test('the movement of the frame before settles an unclear case', () => {
  const fields = scene(-0.02, 0.001, 0.36)
  assert.ok(Math.abs(fit(fields, { a: 0, b: 0, tx: -0.021, ty: 0 })!.tx + 0.02) < 1e-3)
})

test('fields without any agreement give no movement', () => {
  const fields = Array.from({ length: 200 }, (_, i) => ({ x: (i % 20) / 20 - 0.5, y: Math.floor(i / 20) / 20 - 0.25, dx: ((i * 37) % 101) / 500 - 0.1, dy: ((i * 53) % 97) / 500 - 0.1 }))
  assert.equal(fit(fields), null)
})

test('a short gap goes on like the frames around it, a long one stands still', () => {
  const step = (v: number) => [v, 0, 0, 0]
  assert.deepEqual(bridge([null, step(2), null, step(4)], 5).map(s => s[0]), [0, 2, 3, 4])
  assert.deepEqual(bridge([null, step(2), null, null, null, step(4)], 2).map(s => s[0]), [0, 2, 0, 0, 0, 4])
})
