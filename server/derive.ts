// Makes processed versions of a file, one at a time: each of them loads the whole computer.
import { spawn, type ChildProcess } from 'node:child_process'
import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Derived, Media } from '../shared/types.ts'
import { ffmpeg } from './ffmpeg.ts'
import { derivedFile, getMedia, makeMedia, mediaDir, saveMedia } from './media.ts'
import { findMotion } from './motion.ts'
import { copyMotion, copyWords } from './notes.ts'
import { say } from './say.ts'

const FAILED: Record<Derived, string> = {
  cutout: 'Не удалось убрать фон. Подробности в журнале Splyka.',
  clean: 'Не удалось очистить звук. Подробности в журнале Splyka.',
  studio: 'Не удалось обработать голос. Подробности в журнале Splyka.',
  motion: 'Не удалось определить движение камеры. Подробности в журнале Splyka.',
  vocals: 'Не удалось отделить голос. Подробности в журнале Splyka.',
  music: 'Не удалось отделить музыку. Подробности в журнале Splyka.',
}

let queue = Promise.resolve()
const running = new Map<string, { child?: ChildProcess; cancelled: boolean }>()

/** Runs a worker script that reports progress as JSON lines. */
export function runWorker(script: string, args: string[], onMessage: (m: { progress?: number; result?: object; look?: object }) => void, onStart?: (c: ChildProcess) => void) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [join(import.meta.dirname, script), ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    onStart?.(child)
    let buffer = ''
    let errors = ''
    child.stdout!.on('data', d => {
      const lines = (buffer + d).split('\n')
      buffer = lines.pop()!
      for (const line of lines) if (line.startsWith('{')) onMessage(JSON.parse(line))
    })
    child.stderr!.on('data', d => (errors = (errors + d).slice(-3000)))
    child.on('error', reject)
    child.on('close', code => (code === 0 ? resolve() : reject(new Error(errors || `exit code ${code}`))))
  })
}

/** The voice and the music are made by one job. */
const partner = (kind: Derived): Derived[] => (kind === 'vocals' || kind === 'music' ? ['vocals', 'music'] : [kind])
const keyOf = (id: string, kind: Derived) => `${id}:${partner(kind)[0]}`

export function derive(media: Media, kind: Derived) {
  const old = media.derived?.[kind]
  if (old?.status === 'processing' || old?.status === 'ready') return
  const state = { status: 'processing' as const, progress: 0 }
  const kinds = partner(kind)
  const all = <T>(value: T) => Object.fromEntries(kinds.map(k => [k, value]))
  media.derived = { ...media.derived, ...all(state) }
  const key = keyOf(media.id, kind)
  const job: { child?: ChildProcess; cancelled: boolean } = { cancelled: false }
  running.set(key, job)

  const run = async () => {
    if (job.cancelled) throw new Error('cancelled')
    const dir = mediaDir(media.id)
    const partOf = (k: Derived) => join(dir, `part-${derivedFile(media, k)}`)
    const part = partOf(kind)
    try {
      if (kind === 'studio') {
        // Studio sound builds on the cleaned voice: low rumble out, clarity up, even loudness.
        const clean = join(dir, 'clean.flac')
        if (media.derived?.clean?.status !== 'ready') {
          await denoise(media, clean, state, job)
          media.derived = { ...media.derived, clean: { status: 'ready', progress: 1 } }
        }
        await ffmpeg(['-i', clean, '-af', 'highpass=f=80,equalizer=f=250:t=q:w=1:g=-2,equalizer=f=3500:t=q:w=1:g=2.5,deesser=i=0.3,' +
          'acompressor=threshold=-21dB:ratio=3:attack=8:release=160:makeup=2,loudnorm=I=-16:TP=-1.5:LRA=9,aresample=48000,' +
          // A short recording comes out of loudnorm in one piece, too large for FLAC.
          'asetnsamples=n=4096:p=0', '-c:a', 'flac', '-sample_fmt', 's16', part])
      } else if (kind === 'clean') await denoise(media, part, state, job)
      else if (kinds.length > 1) {
        await runWorker('stems-worker.ts', [join(dir, media.file), partOf('vocals'), partOf('music'), String(media.duration)],
          m => (state.progress = m.progress ?? state.progress), c => (job.child = c))
      } else if (kind === 'motion') await findMotion(media, join(dir, media.file), part, v => (state.progress = v))
      else {
        await runWorker('matting-worker.ts', [join(dir, media.file), part, media.kind, String(media.width), String(media.height), String(media.fps), String(media.duration)],
          m => (state.progress = m.progress ?? state.progress), c => (job.child = c))
      }
      if (job.cancelled) throw new Error('cancelled')
      for (const k of kinds) await rename(partOf(k), join(dir, derivedFile(media, k)))
    } finally {
      for (const k of kinds) await rm(partOf(k), { force: true, maxRetries: 10, retryDelay: 200 })
    }
  }

  queue = queue.then(run).then(() => {
    media.derived = { ...media.derived, ...all({ status: 'ready', progress: 1 }) }
  }, error => {
    if (job.cancelled) {
      media.derived = Object.fromEntries(Object.entries(media.derived ?? {}).filter(([k]) => !kinds.includes(k as Derived)))
    } else {
      console.error(kind, 'failed', error.message)
      media.derived = { ...media.derived, ...all({ status: 'error', progress: 0, error: FAILED[kind] }) }
    }
  }).then(async () => {
    running.delete(key)
    if (getMedia(media.id)) await saveMedia(media)
  }).catch(error => console.error(error))
}

async function denoise(media: Media, output: string, state: { progress: number }, job: { child?: ChildProcess }) {
  await runWorker('denoise-worker.ts', [join(mediaDir(media.id), media.file), output, String(media.duration)],
    m => (state.progress = m.progress ?? state.progress), c => (job.child = c))
}

export function cancelDerive(id: string, kind?: Derived) {
  for (const [key, job] of running) {
    if (kind ? key !== keyOf(id, kind) : !key.startsWith(`${id}:`)) continue
    job.cancelled = true
    job.child?.kill()
  }
}

/** Longer side of the largest picture the editor makes. */
export const LARGEST = 3840

/** Makes a changed copy of a file. The copy is a library file of its own. */
function copyOf(source: Media, from: number, name: string, file: string, about: Parameters<typeof makeMedia>[2], script: string, args: (target: string) => string[]) {
  return makeMedia(name, file, { ...about, origin: { id: source.id, from: source.kind === 'image' ? 0 : from } }, async (target, copy) => {
    await copyWords(source, copy, from)
    if (about.alpha) await copyMotion(source, copy, from)
    const job: { child?: ChildProcess; cancelled: boolean } = { cancelled: false }
    const key = `${copy.id}:copy`
    running.set(key, job)
    const run = async () => {
      if (job.cancelled) throw new Error('cancelled')
      await runWorker(script, args(target), m => (copy.progress = m.progress ?? copy.progress), c => (job.child = c))
    }
    const result = queue.then(run)
    queue = result.catch(() => {}).then(() => void running.delete(key))
    return result
  })
}

/** A copy of a stretch of a video with new frames drawn between the old ones. */
export function smooth(media: Media, plan: { from: number; to: number; fps: number; slow: [number, number][] }) {
  const { from, to, fps, slow } = plan
  const about = { kind: media.kind, width: media.width, height: media.height, duration: to - from, hasAudio: media.hasAudio }
  return copyOf(media, from, media.name.replace(/(\.[^.]*)?$/, say(', плавно.mp4', ', smooth.mp4')), 'source.mp4', about, 'between-worker.ts',
    target => [join(mediaDir(media.id), media.file), target, String(media.width), String(media.height), String(media.fps), String(fps), String(from), String(to - from), JSON.stringify(slow)])
}

/** An enlarged copy of a stretch of a file, with at most `fps` frames per second. */
export function enlarge(media: Media, from: number, to: number, side: number, fps: number) {
  const k = Math.min(4, side / Math.max(media.width, media.height))
  const even = (v: number) => Math.round((v * k) / 2) * 2
  const [w, h] = [even(media.width), even(media.height)]
  const still = media.kind === 'image'
  const label = side > 2000 ? '4K' : 'Full HD'
  const name = media.name.replace(/(\.[^.]*)?$/, `, ${label}.${still ? 'png' : 'mp4'}`)
  const about = { kind: media.kind, width: w, height: h, duration: still ? 5 : to - from, hasAudio: media.hasAudio }
  return copyOf(media, from, name, still ? 'source.png' : 'source.mp4', about, 'upscale-worker.ts',
    target => [join(mediaDir(media.id), media.file), target, media.kind, String(media.width), String(media.height), String(w), String(h), String(Math.min(fps, media.fps || 30)), String(from), String(to - from)])
}

/** A copy of a stretch of a file with one object only, on an empty background. */
export function cutObject(media: Media, from: number, to: number, at: number, clicks: object[]) {
  const still = media.kind === 'image'
  const about = { kind: media.kind, width: media.width, height: media.height, duration: still ? 5 : to - from, hasAudio: media.hasAudio && !still, alpha: true }
  return copyOf(media, from, media.name.replace(/(\.[^.]*)?$/, `${say(', вырезано', ', cut out')}.${still ? 'png' : 'webm'}`), still ? 'source.png' : 'source.webm', about, 'object-worker.ts',
    target => [join(mediaDir(media.id), media.file), target, media.kind, String(media.width), String(media.height), String(media.fps), String(from), String(to - from), String(at), JSON.stringify(clicks), about.hasAudio ? '1' : '0'])
}
