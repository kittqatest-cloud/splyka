import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { MediaClip, Project, Track } from '../shared/types.ts'

const root = mkdtempSync(join(tmpdir(), 'skleyka-'))
process.env.SKLEYKA_DATA = join(root, 'data')
const RATE = 48000

/** A steady 440 Hz tone with a click of 3 kHz in every second. */
function tone(seconds: number, level: number) {
  const pcm = new Int16Array(seconds * RATE)
  for (let i = 0; i < pcm.length; i++) {
    const beep = i % RATE < 960 && i >= RATE
    pcm[i] = 32767 * level * Math.sin((2 * Math.PI * (beep ? 3000 : 440) * i) / RATE)
  }
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.byteLength, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28)
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.byteLength, 40)
  return Buffer.concat([head, Buffer.from(pcm.buffer)])
}
const { paths } = await import('../server/paths.ts')
mkdirSync(paths.temp, { recursive: true })
const { importMedia, listMedia } = await import('../server/media.ts')
const { audibleClips, loudness, mixProject, renderAudio } = await import('../server/audio.ts')
const { sourceTime, timeBetween } = await import('../shared/timeline.ts')
const file = join(root, 'tone.wav')
writeFileSync(file, tone(10, 0.4))
const { createReadStream } = await import('node:fs')
const { media } = await importMedia('tone.wav', createReadStream(file))
while (listMedia()[0].status === 'processing') await new Promise(r => setTimeout(r, 50))
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }))

const clip = (start: number, duration: number, extra: Partial<MediaClip> = {}): MediaClip => ({
  id: String(start), type: 'media', kind: 'audio', mediaId: media.id, start, duration, offset: 0, speed: 1, volume: 1, fit: 'contain', flipX: false,
  fadeIn: 0, fadeOut: 0, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, ...extra,
})
async function render(total: number, ...clips: MediaClip[]) {
  const track: Track = { id: 't', kind: 'audio', name: '', muted: false, hidden: false, clips }
  const output = join(root, 'out.f32')
  await renderAudio(audibleClips({ tracks: [track] } as unknown as Project), total, output, ['-ac', '1', '-ar', String(RATE), '-f', 'f32le'])
  const raw = readFileSync(output)
  const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
  assert.ok(Math.abs(pcm.length - total * RATE) < 3, `length ${pcm.length}`)
  return pcm
}
/** Strength of one frequency around a moment. */
function strength(pcm: Float32Array, t: number, hz: number, length = 0.02) {
  let a = 0
  let b = 0
  const n = Math.round(length * RATE)
  const from = Math.round((t - length / 2) * RATE)
  for (let i = 0; i < n; i++) {
    a += (pcm[from + i] ?? 0) * Math.cos((2 * Math.PI * hz * i) / RATE)
    b += (pcm[from + i] ?? 0) * Math.sin((2 * Math.PI * hz * i) / RATE)
  }
  return (2 * Math.hypot(a, b)) / n
}
const near = (a: number, b: number, gap: number, what: string) => assert.ok(Math.abs(a - b) < gap, `${what}: ${a}, expected ${b}`)

test('sound on a speed curve keeps its pitch and stays with the picture', async () => {
  const paced = { speed: 1, curve: [{ s: 2, v: 0.5 }, { s: 4, v: 2 }, { s: 6, v: 0.8 }] }
  const c = clip(0.5, timeBetween(paced, 1, 8), { offset: 1, curve: paced.curve })
  const pcm = await render(c.start + c.duration, c)
  const offsets: number[] = []
  for (const second of [2, 3, 4, 5, 6, 7]) {
    // The click of this source second, found by its frequency.
    const wanted = c.start + timeBetween(c, c.offset, second + 0.01)
    let best = 0
    let at = 0
    for (let t = wanted - 0.2; t < wanted + 0.2; t += 0.002) {
      const s = strength(pcm, t, 3000, 0.01)
      if (s > best) [best, at] = [s, t]
    }
    offsets.push(at - wanted)
  }
  // Speech and picture look joined up to about 45 ms apart.
  assert.ok(offsets.every(o => Math.abs(o) < 0.03), `offsets in ms: ${offsets.map(o => Math.round(o * 1000))}`)
  const middle = c.start + 1.3
  assert.ok(sourceTime(c, middle) % 1 > 0.1)
  near(strength(pcm, middle, 440, 0.05), 0.4, 0.05, 'level of the tone')
})

test('volume keys give the wanted loudness', async () => {
  const pcm = await render(5, clip(1, 4, { keys: { volume: [{ t: 1, v: 0, ease: 'linear' }, { t: 3, v: 1, ease: 'hold' }] } }))
  near(strength(pcm, 1.5, 440), 0, 0.005, 'before the first key')
  near(strength(pcm, 2.5, 440), 0.1, 0.01, 'a quarter of the way')
  near(strength(pcm, 3.5, 440), 0.3, 0.01, 'three quarters')
  near(strength(pcm, 4.5, 440), 0.4, 0.01, 'after the last key')
})

test('a transition crossfades two sounds with even power', async () => {
  const change = { type: 'dissolve', duration: 1, direction: 'left' } as const
  const pcm = await render(6, clip(0, 3, { offset: 1 }), clip(3, 3, { offset: 0, transition: change }))
  // The second file has nothing before its start, so up to the cut only the first one sounds.
  near(strength(pcm, 2.3, 440), 0.4, 0.01, 'before')
  near(strength(pcm, 2.75, 440), 0.4 * Math.cos((0.25 * Math.PI) / 2), 0.01, 'first half')
  near(strength(pcm, 3.7, 440), 0.4, 0.01, 'after')
})

const whole = (video: MediaClip[], audio: MediaClip[], extra: Partial<Project> = {}) => ({
  tracks: [video, audio].map((clips, i): Track => ({ id: String(i), kind: 'audio', name: '', muted: false, hidden: false, clips })), ...extra,
}) as Project
async function mix(project: Project, total: number) {
  const output = join(root, 'mix.f32')
  await mixProject(project, total, output, ['-ac', '1', '-ar', String(RATE), '-f', 'f32le'])
  const raw = readFileSync(output)
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
}

test('music gives way to a voice and comes back', async () => {
  // The "voice" is turned down so far that only the music is measured; its loudness in the file still counts as speech.
  const pcm = await mix(whole([clip(3, 2, { volume: 0.0001 })], [clip(0, 9, { duck: 0.25 })]), 9)
  near(strength(pcm, 1.5, 440), 0.4, 0.01, 'before the voice')
  near(strength(pcm, 4.5, 440), 0.1, 0.01, 'under the voice')
  near(strength(pcm, 7.5, 440), 0.4, 0.01, 'after the voice')
})

test('a finished video gets even loudness', async () => {
  const quiet = whole([], [clip(0, 8, { volume: 0.1 })])
  const file = join(root, 'loud.wav')
  await mixProject(quiet, 8, file, ['-c:a', 'pcm_s16le'])
  assert.ok((await loudness(file)) < -25)
  await mixProject({ ...quiet, loud: true }, 8, file, ['-c:a', 'pcm_s16le'])
  near(await loudness(file), -14, 0.5, 'loudness')
})

test('a cut does not click, a plain division in two is not heard', async () => {
  const jump = await render(4, clip(0, 2), clip(2, 2, { id: 'b', offset: 3.0011 }))
  assert.ok(Math.abs(jump[2 * RATE]) < 0.01 && Math.abs(jump[2 * RATE - 1]) < 0.01)
  const plain = await render(4, clip(0, 2.5005), clip(2.5005, 1.4995, { id: 'b', offset: 2.5005 }))
  near(strength(plain, 2.5005, 440, 0.01), 0.4, 0.02, 'level over the division')
})
