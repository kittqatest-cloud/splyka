import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readJpegSize } from '../server/jpeg.ts'

/** The beginning of a JPEG of 400 by 300 with an orientation mark. */
const photo = (turn: number | null, little = true) => {
  const short = (n: number) => (little ? [n & 255, n >> 8] : [n >> 8, n & 255])
  const long = (n: number) => (little ? [...short(n), 0, 0] : [0, 0, ...short(n)])
  const tiff = [...Buffer.from(little ? 'II' : 'MM'), ...short(42), ...long(8), ...short(2), ...short(0x10f), ...short(2), ...long(1), ...long(0), ...short(0x112), ...short(3), ...long(1), ...short(turn ?? 1), 0, 0, ...long(0)]
  const exif = [...Buffer.from('Exif\0\0'), ...tiff]
  return Buffer.from([0xff, 0xd8, ...(turn === null ? [] : [0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255, ...exif]), 0xff, 0xc4, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, 1, 44, 1, 144, 1, 1, 17, 0, 0, 0])
}

test('a photo taken upright is higher than wide, whatever way the phone wrote it', () => {
  for (const little of [true, false]) {
    for (const turn of [5, 6, 7, 8]) assert.deepEqual(readJpegSize(photo(turn, little)), { width: 300, height: 400 })
    for (const turn of [1, 2, 3, 4]) assert.deepEqual(readJpegSize(photo(turn, little)), { width: 400, height: 300 })
  }
  assert.deepEqual(readJpegSize(photo(null)), { width: 400, height: 300 })
  assert.equal(readJpegSize(Buffer.from('not a picture at all')), null)
})
