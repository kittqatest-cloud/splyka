// Small things known about a library file: what is said in it and where its music has beats. They lie next to the file.
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { findBeats } from '../shared/beats.ts'
import type { Beats, Look, Media, Motion, Transcript, Word } from '../shared/types.ts'
import { runWorker } from './derive.ts'
import { ffmpeg } from './ffmpeg.ts'
import { mediaDir, saveMedia } from './media.ts'

const note = (media: Media, name: string) => join(mediaDir(media.id), `${name}.json`)
async function read<T>(media: Media, name: string): Promise<T | null> {
  const file = note(media, name)
  return existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : null
}

export const readWords = (media: Media) => read<Transcript>(media, 'words')
export async function saveWords(media: Media, transcript: Transcript) {
  await writeFile(note(media, 'words'), JSON.stringify(transcript))
  media.spoken = true
  await saveMedia(media)
}
/** A copy of a stretch of a file says the same words. */
export async function copyWords(from: Media, to: Media, start: number) {
  const known = await readWords(from)
  if (!known) return
  const words = known.words.map((w): Word => ({ ...w, start: w.start - start, end: w.end - start })).filter(w => w.end > 0 && w.start < to.duration)
  await saveWords(to, { ...known, words })
}
/** The camera moves the same way in a copy. It could not be measured there again: the background is gone. */
export async function copyMotion(from: Media, to: Media, start: number) {
  const motion = from.derived?.motion?.status === 'ready' ? await read<Motion>(from, 'motion') : null
  if (!motion || Math.abs(motion.fps - (to.fps || motion.fps)) > 0.01) return
  const first = Math.round(start * motion.fps)
  await writeFile(note(to, 'motion'), JSON.stringify({ ...motion, path: motion.path.slice(first * 4, (first + Math.ceil(to.duration * motion.fps) + 1) * 4) }))
  to.derived = { ...to.derived, motion: { status: 'ready', progress: 1 } }
}

/** What the picture is like. `signal` stops the work when nobody waits for it any more. */
export async function lookOf(media: Media, people: boolean, signal: AbortSignal): Promise<Look> {
  const known = await read<Look & { withPeople: boolean }>(media, 'look')
  // Notes of an earlier version may lack a part: the file is looked at again.
  if (known?.colours && known.hash && (known.withPeople || !people)) return known
  let look: Look | undefined
  await runWorker('look-worker.ts', [join(mediaDir(media.id), media.file), media.kind, String(media.width), String(media.height), String(media.duration), people ? '1' : '0'],
    m => (look = (m.look as Look) ?? look), child => signal.addEventListener('abort', () => child.kill(), { once: true }))
  if (!look) throw new Error('No look')
  await writeFile(note(media, 'look'), JSON.stringify({ ...look, withPeople: people }))
  return look
}

const RATE = 11025
export async function beatsOf(media: Media): Promise<Beats> {
  const known = await read<Beats>(media, 'beats')
  if (known) return known
  const parts: Buffer[] = []
  // Twenty minutes are more than any song, and they fit into memory.
  await ffmpeg(['-i', join(mediaDir(media.id), media.file), '-map', '0:a:0', '-t', '1200', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'], { onData: d => parts.push(d) })
  const all = Buffer.concat(parts)
  const beats = findBeats(new Float32Array(all.buffer.slice(all.byteOffset, all.byteOffset + all.length - (all.length % 4))), RATE)
  await writeFile(note(media, 'beats'), JSON.stringify(beats))
  return beats
}
