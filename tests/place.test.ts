import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyFix, MAX_ZOOM, steady, undoFix, zoomFor } from '../shared/motion.ts'
import { objectAt, objectOnFrame, placeAt, replaceFile, toPicture } from '../shared/place.ts'
import { sourceTime } from '../shared/timeline.ts'
import type { Clip, MediaClip, Project, TextClip, Tracking } from '../shared/types.ts'

const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`)
const transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }
const video = (extra: Partial<MediaClip> = {}): MediaClip => ({ id: 'v', type: 'media', kind: 'video', mediaId: 'm', start: 0, duration: 4, offset: 0, speed: 1, volume: 1, fit: 'contain', flipX: false, fadeIn: 0, fadeOut: 0, transform, ...extra })
const title = (extra: Partial<TextClip> = {}) => ({ id: 't', type: 'text', text: 'a', style: {}, start: 0, duration: 4, fadeIn: 0, fadeOut: 0, transform, ...extra }) as TextClip
const project = (aspect: Project['aspect'], ...clips: Clip[]): Project => ({
  id: 'p', name: '', aspect, fps: 30, background: '#000', createdAt: 0, updatedAt: 0,
  tracks: clips.map((c, i) => ({ id: String(i), kind: c.type === 'text' ? 'text' : 'video', name: '', muted: false, hidden: false, clips: [c] })),
})
/** The object goes from the left to the right third of the picture in four seconds and doubles in size. */
const tracking: Tracking = { id: 'o', from: 0, step: 0.1, aspect: 16 / 9, lost: 0, boxes: Array.from({ length: 41 }, (_, i) => [-0.3 + 0.015 * i, 0.1, 0.1 + 0.0025 * i, 0.2]).flat() }
const none = { fix: () => null }

test('smoothing takes out the shake, keeps the pan and never shows the edge', () => {
  const path = Array.from({ length: 300 }, (_, i) => [0.002 * i + 0.01 * Math.sin(i * 1.3), 0.012 * Math.sin(i * 0.9), 0.01 * Math.sin(i * 1.1), 0.004 * Math.sin(i)]).flat()
  const motion = { fps: 30, ratio: 9 / 16, path }
  const fixes = steady(motion, 0.5)
  assert.equal(fixes.length, 300)
  fixes.forEach((f, i) => {
    // Every corner of the frame has to be inside the moved picture.
    for (const [x, y] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
      const [u, v] = undoFix(f, x, y, 16 / 9)
      assert.ok(Math.abs(u) <= 0.5 + 1e-6 && Math.abs(v) <= 0.5 + 1e-6, `edge on frame ${i}`)
    }
    if (i) assert.ok(Math.abs(f.scale - fixes[i - 1].scale) < 0.012)
  })
  // What remains in the middle of the video is an even pan.
  for (let i = 60; i < 240; i++) near((path[i * 4] + fixes[i].x / fixes[i].scale) - (path[(i - 1) * 4] + fixes[i - 1].x / fixes[i - 1].scale), 0.002, 0.0012)
})

test('a jump too large to hide is only softened', () => {
  const path = Array.from({ length: 120 }, (_, i) => [i > 60 ? 0.9 : 0, 0, 0, 0]).flat()
  const fixes = steady({ fps: 30, ratio: 9 / 16, path }, 1)
  assert.ok(Math.max(...fixes.map(f => f.scale)) <= MAX_ZOOM + 1e-6)
  for (const f of fixes) assert.ok(Math.abs(undoFix(f, 0.5, 0.5, 16 / 9)[0]) <= 0.5 + 1e-6)
})

test('zoom for a plain shift, and a correction can be undone', () => {
  near(zoomFor(0, 0, 0, 1, 9 / 16), 1)
  near(zoomFor(0.05, 0, 0, 1, 9 / 16), 1 / 0.9)
  const fix = { x: 0.03, y: -0.02, angle: 0.1, scale: 1.2 }
  const [x, y] = undoFix(fix, ...applyFix(fix, 0.2, -0.3, 16 / 9), 16 / 9)
  near(x, 0.2)
  near(y, -0.3)
})

test('an attached title moves and grows with the object, a split does not break it', () => {
  const host = video({ tracking })
  const start = objectOnFrame(project('16:9', host), host, 0, none)
  near(start.x, -0.3)
  near(start.width, 0.1 * 16 / 9)
  const text = title({ follow: { id: 'o', size: 0.1 * 16 / 9 }, transform: { ...transform, y: -0.2 } })
  const at = placeAt(project('16:9', text, host), text, 4 - 1e-9, none)
  near(at.x, 0.3, 1e-4)
  near(at.scale, 2, 1e-3)
  near(at.y, 0.1 - 0.4, 1e-3)
  // In a tall frame that the same video fills, the title keeps its distance in proportion to the object.
  const tall = project('9:16', text, { ...host, fit: 'cover' } as MediaClip)
  const object = objectOnFrame(tall, tall.tracks[1].clips[0] as MediaClip, 2, none)
  near((placeAt(tall, text, 2, none).y - object.y) * 1920 / (object.width * 1080), -0.2 / (0.1 * 16 / 9), 1e-3)
  // Two halves of the video: the title takes the one on screen.
  const p = project('16:9', text, video({ id: 'a', duration: 2, tracking }), video({ id: 'b', start: 2, duration: 2, offset: 2, tracking }))
  near(placeAt(p, text, 1, none).x, -0.15, 1e-4)
  near(placeAt(p, text, 3, none).x, 0.15, 1e-4)
  // Nothing to follow any more: the title stays where its own values put it.
  near(placeAt(project('16:9', text), text, 1, none).y, -0.2)
})

test('the object is kept in the centre while there is picture left', () => {
  const host = video({ tracking, centred: true, fit: 'cover' })
  const p = project('9:16', host)
  near(objectOnFrame(p, host, 2, none).x, 0, 0.02)
  near(objectOnFrame(p, host, 1, none).x, 0, 0.1)
  // A wide picture that only fits has nothing to spare.
  near(placeAt(project('9:16', video({ tracking, centred: true })), video({ tracking, centred: true }), 1, none).x, 0)
  // The object at the very edge: the frame stops at the end of the picture.
  const edge = { ...tracking, boxes: Array.from({ length: 41 }, () => [0.49, 0, 0.02, 0.02]).flat() }
  const wide = video({ tracking: edge, centred: true, fit: 'cover' })
  const width = (16 / 9) / (9 / 16)
  near(placeAt(project('9:16', wide), wide, 2, none).x, -(width - 1) / 2, 0.01)
})

test('a point of the frame finds its place in a turned, mirrored and moved picture', () => {
  const clip = video({ flipX: true, tracking, transform: { x: 0.1, y: -0.05, scale: 1.4, rotation: 30, opacity: 1 } })
  const p = project('1:1', clip)
  const fix = { x: 0.02, y: 0.01, angle: 0.05, scale: 1.1 }
  const tools = { fix: () => fix }
  const object = objectOnFrame(p, clip, 1, tools)
  const [x, y] = toPicture(p, clip, 1, object.x, object.y, 16 / 9, tools)
  const [ox, oy] = objectAt(tracking, 1)
  near(x, ox)
  near(y, oy)
})

test('an enlarged copy of a part of the file shows the same moments', () => {
  const clip = video({ offset: 5, duration: 2, tracking: { ...tracking, from: 4 }, curve: [{ s: 5, v: 1 }, { s: 8, v: 2 }], larger: { mediaId: 'n', from: 4.7 } })
  const next = replaceFile(clip, 'n', 4.7, 4)!
  for (const t of [0, 0.7, 1.9]) near(sourceTime(next, t) + 4.7, sourceTime(clip, t))
  assert.deepEqual(objectAt(next.tracking!, 1).map(v => v.toFixed(4)), objectAt(clip.tracking!, 5.7).map(v => v.toFixed(4)))
  assert.equal(next.larger, undefined)
  assert.equal(replaceFile(clip, 'n', 4.7, 1), null)
})
