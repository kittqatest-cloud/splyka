// Exports a project without a window: Chrome or Edge on this computer opens the editor page, which draws and encodes the video.
// A phone uses it, because its own browser cannot encode over the home network.
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { RenderJob, RenderOptions } from '../shared/types.ts'
import { findBrowser } from './browser.ts'
import { paths } from './paths.ts'

/** Milliseconds without news from the page. */
const SILENCE = 90_000
interface Entry { job: RenderJob; projectId: string; options: RenderOptions; child: ChildProcess; timer: NodeJS.Timeout }
const jobs = new Map<string, Entry>()

export function startRender(projectId: string, options: RenderOptions, port: number): RenderJob {
  if ([...jobs.values()].some(e => e.job.status === 'running')) throw Object.assign(new Error('Один ролик уже собирается. Дождитесь его.'), { status: 409 })
  const browser = findBrowser()
  if (!browser) throw Object.assign(new Error('Для экспорта на компьютере нужен Chrome или Edge.'), { status: 409 })
  const id = randomUUID()
  const profile = join(paths.temp, `render-${id.slice(0, 8)}`)
  const job: RenderJob = { id, status: 'running', progress: 0, stage: 'Готовлю' }
  const child = spawn(browser, [`http://localhost:${port}/?render=${id}`, '--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--window-size=1280,800'], { stdio: 'ignore' })
  const entry: Entry = { job, projectId, options, child, timer: setTimeout(() => {}, 0) }
  jobs.set(id, entry)
  const fail = () => finish(id, { error: 'Экспорт прервался. Попробуйте ещё раз.' })
  child.on('error', fail)
  child.on('exit', () => {
    fail()
    void rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }).catch(() => {})
  })
  listen(entry)
  return job
}

function listen(entry: Entry) {
  clearTimeout(entry.timer)
  entry.timer = setTimeout(() => finish(entry.job.id, { error: 'Экспорт завис и остановлен.' }), SILENCE)
}

export const getRender = (id: string) => jobs.get(id)
export function reportRender(id: string, progress: number, stage: string) {
  const entry = jobs.get(id)
  if (entry?.job.status !== 'running') return false
  Object.assign(entry.job, { progress, stage })
  listen(entry)
  return true
}
export function finish(id: string, end: { result?: RenderJob['result']; error?: string }) {
  const entry = jobs.get(id)
  if (entry?.job.status !== 'running') return
  clearTimeout(entry.timer)
  Object.assign(entry.job, end.result ? { status: 'done', progress: 1, result: end.result } : { status: 'error', error: end.error })
  entry.child.kill()
}
