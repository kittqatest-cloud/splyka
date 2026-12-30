import { closeSync, openSync, readSync } from 'node:fs'

/** Width and height of a JPEG the way it is shown: phones save upright photos lying on their side and only write down the turn. */
export function jpegSize(file: string): { width: number; height: number } | null {
  const data = Buffer.alloc(1 << 20)
  const fd = openSync(file, 'r')
  const length = readSync(fd, data, 0, data.length, 0)
  closeSync(fd)
  return readJpegSize(data.subarray(0, length))
}

export function readJpegSize(data: Buffer): { width: number; height: number } | null {
  if (data.length < 4 || data.readUInt16BE(0) !== 0xffd8) return null
  let turned = false
  for (let i = 2; i + 9 < data.length && data[i] === 0xff; ) {
    const mark = data[i + 1]
    const size = data.readUInt16BE(i + 2)
    if (mark === 0xe1 && data.toString('latin1', i + 4, i + 8) === 'Exif') turned = turnOf(data.subarray(i + 10, i + 2 + size)) >= 5
    // The frame header; the three marks left out look alike but are tables.
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) {
      const [height, width] = [data.readUInt16BE(i + 5), data.readUInt16BE(i + 7)]
      return turned ? { width: height, height: width } : { width, height }
    }
    i += 2 + size
  }
  return null
}

/** The EXIF orientation: from 5 on the picture lies on its side. */
function turnOf(tiff: Buffer): number {
  try {
    const little = tiff.toString('latin1', 0, 2) === 'II'
    const short = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at))
    const start = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4)
    for (let k = 0; k < short(start); k++) if (short(start + 2 + k * 12) === 0x112) return short(start + 10 + k * 12)
  } catch { /* A broken table means no turn. */ }
  return 1
}
