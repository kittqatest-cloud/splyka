import type { SmoothPlan } from '../shared/smooth.ts'
import type { Beats, Look, ModelId, Transcript, ModelState, PhoneAccess, RenderJob, RenderOptions, Derived, ImportResult, Media, MediaClip, Project, ProjectSummary, StorageReport, TrackJob, TranscribeJob, Voice } from '../shared/types.ts'
import { lang, tr } from './lang.ts'

/** A click on an object: shares of the picture from its top left corner. */
export interface Click {
  x: number
  y: number
  /** False takes a place away from the object. */
  add: boolean
}

/** The question about a download that is on the screen now. One at a time: the others wait for the same answer. */
let asked: { id: ModelId; finish: (ready: boolean) => void; answer: Promise<boolean> } | null = null
const watchers = new Set<() => void>()
export const modelRequest = { get: () => asked, subscribe: (fn: () => void) => (watchers.add(fn), () => void watchers.delete(fn)) }
export async function askModel(id: ModelId): Promise<boolean> {
  while (asked) if (asked.id === id) return asked.answer; else await asked.answer
  let resolve!: (ready: boolean) => void
  const answer = new Promise<boolean>(done => (resolve = done))
  asked = { id, answer, finish: ready => {
    asked = null
    resolve(ready)
    watchers.forEach(fn => fn())
  } }
  watchers.forEach(fn => fn())
  return answer
}

async function call<T>(method: string, url: string, body?: BodyInit | object, headers: Record<string, string> = {}): Promise<T> {
  const raw = body instanceof Blob || body instanceof Uint8Array
  const res = await fetch(url, {
    method,
    headers: { 'x-skleyka': '1', 'x-lang': lang, ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers },
    body: raw ? (body as BodyInit) : body ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw new Error(tr('Сервер не отвечает. Проверьте, что Splyka запущена.'))
  })
  if (!res.ok) {
    const problem = await res.json().catch(() => null)
    // The action is repeated once the missing part is here.
    if (problem?.need && (await askModel(problem.need))) return call(method, url, body, headers)
    throw Object.assign(new Error(problem?.error ?? tr('Ошибка {0}', res.status)), { status: res.status })
  }
  return res.json()
}

export const api = {
  status: () => call<{ ffmpeg: boolean }>('GET', '/api/status'),
  models: () => call<ModelState[]>('GET', '/api/models'),
  fetchModel: (id: ModelId) => call<ModelState>('POST', `/api/models/${id}`),
  stopModel: (id: ModelId) => call('DELETE', `/api/models/${id}`),
  media: () => call<Media[]>('GET', '/api/media'),
  // XMLHttpRequest tells how much has been sent: a video from a phone takes a while.
  importMedia: (file: File, onProgress: (share: number) => void) => new Promise<ImportResult>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('POST', '/api/media')
    request.setRequestHeader('x-skleyka', '1')
    request.setRequestHeader('x-filename', encodeURIComponent(file.name))
    request.setRequestHeader('content-type', 'application/octet-stream')
    request.responseType = 'json'
    request.upload.onprogress = e => onProgress(e.total ? e.loaded / e.total : 0)
    request.onerror = () => reject(new Error(tr('Не удалось передать «{0}». Проверьте связь и попробуйте ещё раз.', file.name)))
    request.onload = () => (request.status < 300 ? resolve(request.response) : reject(new Error(request.response?.error ?? tr('Ошибка {0}', request.status))))
    request.send(file)
  }),
  removeMedia: (id: string) => call('DELETE', `/api/media/${id}`),
  pick: () => call<ImportResult[]>('POST', '/api/pick'),
  derive: (id: string, kind: Derived) => call<Media>('POST', `/api/media/${id}/derive/${kind}`),
  cancelDerive: (id: string, kind: Derived) => call('DELETE', `/api/media/${id}/derive/${kind}`),
  enlarge: (id: string, from: number, to: number, side: number, fps: number) => call<Media>('POST', `/api/media/${id}/enlarge`, { from, to, side, fps }),
  smooth: (id: string, plan: SmoothPlan) => call<Media>('POST', `/api/media/${id}/smooth`, plan),
  track: (mediaId: string, from: number, to: number, at: number, box: number[]) => call<TrackJob>('POST', '/api/track', { mediaId, from, to, at, box }),
  trackJob: (id: string) => call<TrackJob>('GET', `/api/track/${id}`),
  cancelTrack: (id: string) => call('DELETE', `/api/track/${id}`),
  focus: (mediaId: string, from: number, to: number, frame: number) => call<TrackJob>('POST', '/api/focus', { mediaId, from, to, frame }),
  lookAtObject: (mediaId: string, at: number, clicks: Click[]) => call<{ mask: string }>('POST', '/api/object/look', { mediaId, at, clicks }),
  cutObject: (mediaId: string, from: number, to: number, at: number, clicks: Click[]) => call<Media>('POST', '/api/object/cut', { mediaId, from, to, at, clicks }),
  words: (id: string) => call<Transcript>('GET', `/api/media/${id}/words`),
  /** Closing the request stops the work. */
  look: (id: string, signal: AbortSignal) => fetch(`/api/media/${id}/look`, { signal }).then(async r => {
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? tr('Ошибка {0}', r.status))
    return (await r.json()) as Look
  }),
  music: (id: string) => call<ImportResult>('POST', `/api/music/${id}`),
  beats: (id: string) => call<Beats>('GET', `/api/media/${id}/beats`),
  luts: () => call<{ id: string; name: string }[]>('GET', '/api/luts'),
  addLut: (file: File) => call<{ id: string; name: string }>('POST', '/api/luts', new Blob([file], { type: 'text/plain' }), { 'content-type': 'text/plain', 'x-filename': encodeURIComponent(file.name) }),
  removeLut: (id: string) => call('DELETE', `/api/luts/${id}`),
  voices: () => call<Voice[]>('GET', '/api/voices'),
  speak: (text: string, voice: string, speed: number) => call<ImportResult>('POST', '/api/speak', { text, voice, speed }),
  storage: () => call<StorageReport>('GET', '/api/storage'),
  deleteUnused: (ids: string[]) => call<{ freed: number }>('POST', '/api/storage/delete', { ids }),
  emptyTrash: () => call<{ freed: number }>('POST', '/api/storage/trash'),
  saveCover: (id: string, picture: Blob) => call('PUT', `/api/projects/${id}/cover`, picture, { 'content-type': 'image/jpeg' }),
  projects: () => call<ProjectSummary[]>('GET', '/api/projects'),
  project: (id: string) => call<Project>('GET', `/api/projects/${id}`),
  /** `base` is the version the changes were made to. */
  saveProject: (p: Project, base = 0) => call('PUT', `/api/projects/${p.id}?base=${base}`, p),
  projectVersion: (id: string) => call<{ updatedAt: number }>('GET', `/api/projects/${id}/version`),
  removeProject: (id: string) => call('DELETE', `/api/projects/${id}`),
  /** With `keep` the words are saved with that file. */
  transcribe: (clips: MediaClip[], language: string, keep?: string) => call<TranscribeJob>('POST', '/api/transcribe', { clips, language, keep }),
  transcribeJob: (id: string) => call<TranscribeJob>('GET', `/api/transcribe/${id}`),
  cancelTranscribe: (id: string) => call('DELETE', `/api/transcribe/${id}`),
  startExport: () => call<{ id: string }>('POST', '/api/export'),
  exportChunk: (id: string, data: Uint8Array<ArrayBuffer>) => call('POST', `/api/export/${id}/chunk`, data, { 'content-type': 'application/octet-stream' }),
  finishExport: (id: string, project: Project, codec: string) => call<{ file: string; size: number; folder: string }>('POST', `/api/export/${id}/finish`, { project, codec }),
  cancelExport: (id: string) => call('DELETE', `/api/export/${id}`),
  shortcut: () => call<{ made: boolean }>('GET', '/api/shortcut'),
  makeShortcut: () => call<{ made: boolean }>('POST', '/api/shortcut'),
  phone: () => call<PhoneAccess>('GET', '/api/phone'),
  startPhone: () => call<PhoneAccess>('POST', '/api/phone'),
  keepPhone: (always: boolean) => call<PhoneAccess>('PUT', '/api/phone', { always }),
  stopPhone: (forget = false) => call<PhoneAccess>('DELETE', `/api/phone${forget ? '?forget=1' : ''}`),
  startRender: (projectId: string, options: RenderOptions) => call<RenderJob>('POST', '/api/render', { projectId, options }),
  renderJob: (id: string) => call<RenderJob>('GET', `/api/render/${id}`),
  reportRender: (id: string, news: object) => call<{ go: boolean }>('POST', `/api/render/${id}`, news),
  cancelRender: (id: string) => call('DELETE', `/api/render/${id}`),
  reveal: (file: string) => call('POST', '/api/reveal', { file }),
}

export const mediaUrl = (id: string, part: 'file' | 'thumbs' | 'screen' | 'peaks' | Derived = 'file') => `/media/${id}/${part}`
