import { randomUUID } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Media, TrackJob, Tracking } from '../shared/types.ts'
import { runWorker } from './derive.ts'
import { mediaDir } from './media.ts'
import { paths } from './paths.ts'

export const trackReady = () => existsSync(paths.tracking)

const jobs = new Map<string, { job: TrackJob; child?: ChildProcess; cancelled: boolean }>()
export const getTrack = (id: string) => jobs.get(id)?.job
export function cancelTrack(id: string) {
  const entry = jobs.get(id)
  if (!entry) return
  entry.cancelled = true
  entry.child?.kill()
}

/** Follows the object inside `box` between two moments of the file. */
export function startTrack(media: Media, from: number, to: number, at: number, box: number[]): TrackJob {
  const job: TrackJob = { id: randomUUID(), status: 'running', progress: 0 }
  const entry: { job: TrackJob; child?: ChildProcess; cancelled: boolean } = { job, cancelled: false }
  jobs.set(job.id, entry)
  const end = Math.min(to, media.duration - 0.5 / (media.fps || 30))
  runWorker('track-worker.ts', [join(mediaDir(media.id), media.file), String(media.width), String(media.height), String(Math.min(30, media.fps || 30)),
    String(Math.max(0, from)), String(end), String(at), JSON.stringify(box)], m => {
    if (m.progress !== undefined) job.progress = m.progress
    if (m.result) job.result = { id: job.id.slice(0, 8), ...(m.result as Omit<Tracking, 'id'>) }
  }, child => (entry.child = child)).then(() => {
    if (!job.result) throw new Error('No result')
    Object.assign(job, { status: 'done', progress: 1 })
  }).catch(error => {
    if (!entry.cancelled) console.error('tracking failed', error.message)
    Object.assign(job, { status: 'error', error: entry.cancelled ? 'Остановлено' : 'Не удалось проследить за объектом. Подробности в окне сервера.' })
  })
  return job
}
