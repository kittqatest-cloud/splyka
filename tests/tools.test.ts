import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hdrKind, hdrTable, toSdr } from '../server/hdr.ts'
import { between, fitToEdges, small } from '../server/masks.ts'
import { readCube } from '../shared/cube.ts'
import { photoShow, showTimes } from '../shared/photos.ts'
import { mediaBox, objectAt, objectOnFrame, seenBox, toPicture } from '../shared/place.ts'
import type { MediaClip, Project } from '../shared/types.ts'

const at = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }
const near = (a: number, b: number, gap = 0.01) => assert.ok(Math.abs(a - b) < gap, `${a} is not ${b}`)

test('HDR white paper stays almost white, middle tones keep their brightness', () => {
  assert.equal(hdrKind('arib-std-b67'), 'hlg')
  assert.equal(hdrKind('bt709'), undefined)
  near(toSdr([0.75, 0.75, 0.75], 'hlg')[0], 0.95, 0.02)
  near(toSdr([0.5807, 0.5807, 0.5807], 'pq')[0], 0.95, 0.02)
  assert.deepEqual(toSdr([0, 0, 0], 'hlg').map(v => Math.round(v * 100)), [0, 0, 0])
  // Brighter light is never darker in the result.
  let last = -1
  for (let v = 0; v <= 1; v += 0.05) {
    const now = toSdr([v, v, v], 'hlg')[1]
    assert.ok(now >= last)
    last = now
  }
  const { size, data } = readCube(hdrTable('hlg', 9))
  assert.equal(size, 9)
  near(data.at(-1)!, 1)
})

test('a broken colour table is refused', () => {
  assert.throws(() => readCube('hello'))
  assert.throws(() => readCube('LUT_3D_SIZE 2\n0 0 0\n1 1 1'))
})

test('a crop fills the place of the clip with what is left', () => {
  const clip = { fit: 'contain' as const, flipX: false, crop: { left: 0.5, right: 0, top: 0, bottom: 0 } }
  const box = mediaBox(clip, at, 1080, 1920, 2000, 1000)
  const seen = seenBox(clip, box)
  near(seen.width, 1080)
  near(seen.height, 1080)
  near(seen.cx, 540)
  near(seen.cy, 960)
  near(box.width, 2160)
  // Turned and mirrored, the seen part still stands in the middle.
  const other = { ...clip, flipX: true }
  const turned = seenBox(other, mediaBox(other, { ...at, rotation: 30 }, 1080, 1920, 2000, 1000))
  near(turned.cx, 540)
  near(turned.cy, 960)
})

test('points of the frame are found in a cropped picture', () => {
  const clip: MediaClip = { id: 'c', type: 'media', kind: 'video', mediaId: 'm', start: 0, duration: 5, offset: 0, speed: 1, volume: 1, fit: 'contain', flipX: false, fadeIn: 0, fadeOut: 0, transform: at,
    crop: { left: 0.5, right: 0, top: 0, bottom: 0 }, tracking: { id: 't', from: 0, step: 1, boxes: [0.25, 0, 0.1, 0.1, 0.25, 0, 0.1, 0.1], aspect: 2, lost: 0 } }
  const project: Project = { id: 'p', name: '', aspect: '9:16', fps: 30, background: '', createdAt: 0, updatedAt: 0, tracks: [{ id: 'v', kind: 'video', name: '', muted: false, hidden: false, clips: [clip] }] }
  const [x, y] = toPicture(project, clip, 1, 0, 0, 2, { fix: () => null })
  near(x, 0.25)
  near(y, 0)
  const object = objectOnFrame(project, clip, 1, { fix: () => null })
  near(object.x, 0)
  near(object.y, 0)
})

test('the frame does not glide between two shots', () => {
  const boxes = Array.from({ length: 20 }, (_, i) => [i < 10 ? -0.4 : 0.4, 0, 0.1, 0.1]).flat()
  const track = { id: 't', from: 0, step: 0.2, boxes, aspect: 2, lost: 0 }
  assert.ok(objectAt(track, 1.8, 0.45)[0] > -0.35)
  near(objectAt({ ...track, shots: [1.9] }, 1.7, 0.45)[0], -0.4)
  near(objectAt({ ...track, shots: [1.9] }, 2.1, 0.45)[0], 0.4)
})

test('photos change on the beat and stand one after another', () => {
  const options = { start: 10, fps: 30, frame: 16 / 9, seconds: 2, motion: true, transition: 'mix' as const, beats: Array.from({ length: 10 }, (_, i) => 10 + i * 0.7) }
  const times = showTimes(4, options)
  assert.deepEqual(times.map(t => Number(t.toFixed(1))), [10, 12.1, 14.2, 16.3, 18.3])
  const show = photoShow([[1600, 900], [900, 1600], [1600, 1200]].map(([width, height], i) => ({ id: String(i), width, height })), options)
  assert.deepEqual(show.map(c => c.fit), ['cover', 'contain', 'cover'])
  assert.equal(show[0].transition, undefined)
  for (let i = 1; i < show.length; i++) near(show[i].start, show[i - 1].start + show[i - 1].duration, 1e-6)
})

test('a mask moves with the picture and keeps to its edges', () => {
  const side = 256
  const square = (x0: number) => Uint8Array.from({ length: side * side }, (_, i) => {
    const [x, y] = [i % side, Math.floor(i / side)]
    return x >= x0 && x < x0 + 60 && y >= 90 && y < 150 ? 220 + ((x - x0) * 7 + y * 5) % 30 : 40 + ((x * 3 + y * 11) % 25)
  })
  const mask = (x0: number) => Float32Array.from({ length: side * side }, (_, i) => (i % side >= x0 && i % side < x0 + 60 && i >= 90 * side && i < 150 * side ? 8 : -8))
  const moved = between(small(square(80), side), [{ mask: mask(70), view: small(square(70), side), weight: 0.5 }, { mask: mask(90), view: small(square(90), side), weight: 0.5 }])
  const truth = mask(80)
  const misses = moved.filter((v, i) => v > 0 !== truth[i] > 0).length
  assert.ok(misses < 500, `${misses} wrong points of 3600`)
  const alpha = fitToEdges(truth, side, square(80), side, side)
  assert.equal(alpha[120 * side + 110], 255)
  assert.equal(alpha[120 * side + 30], 0)
})
