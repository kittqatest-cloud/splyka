import type { SmoothPlan } from '../shared/smooth.ts'
import type { ModelId, ModelState, Derived, ImportResult, Media, MediaClip, Project, ProjectSummary, StorageReport, TrackJob, TranscribeJob, Voice } from '../shared/types.ts'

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
    headers: { 'x-skleyka': '1', ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers },
    body: raw ? (body as BodyInit) : body ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw new Error('Сервер не отвечает. Проверьте, что Splyka запущена.')
  })
  if (!res.ok) {
    const problem = await res.json().catch(() => null)
    // The action is repeated once the missing part is here.
    if (problem?.need && (await askModel(problem.need))) return call(method, url, body, headers)
    throw new Error(problem?.error ?? `Ошибка ${res.status}`)
  }
  return res.json()
}

export const api = {
  status: () => call<{ ffmpeg: boolean }>('GET', '/api/status'),
  models: () => call<ModelState[]>('GET', '/api/models'),
  fetchModel: (id: ModelId) => call<ModelState>('POST', `/api/models/${id}`),
  stopModel: (id: ModelId) => call('DELETE', `/api/models/${id}`),
  media: () => call<Media[]>('GET', '/api/media'),
  importMedia: (file: File) => call<ImportResult>('POST', '/api/media', file, { 'x-filename': encodeURIComponent(file.name), 'content-type': 'application/octet-stream' }),
  removeMedia: (id: string) => call('DELETE', `/api/media/${id}`),
  pick: () => call<ImportResult[]>('POST', '/api/pick'),
  derive: (id: string, kind: Derived) => call<Media>('POST', `/api/media/${id}/derive/${kind}`),
  cancelDerive: (id: string, kind: Derived) => call('DELETE', `/api/media/${id}/derive/${kind}`),
  enlarge: (id: string, from: number, to: number, side: number, fps: number) => call<Media>('POST', `/api/media/${id}/enlarge`, { from, to, side, fps }),
  smooth: (id: string, plan: SmoothPlan) => call<Media>('POST', `/api/media/${id}/smooth`, plan),
  track: (mediaId: string, from: number, to: number, at: number, box: number[]) => call<TrackJob>('POST', '/api/track', { mediaId, from, to, at, box }),
  trackJob: (id: string) => call<TrackJob>('GET', `/api/track/${id}`),
  cancelTrack: (id: string) => call('DELETE', `/api/track/${id}`),
  voices: () => call<Voice[]>('GET', '/api/voices'),
  speak: (text: string, voice: string, speed: number) => call<ImportResult>('POST', '/api/speak', { text, voice, speed }),
  storage: () => call<StorageReport>('GET', '/api/storage'),
  deleteUnused: (ids: string[]) => call<{ freed: number }>('POST', '/api/storage/delete', { ids }),
  emptyTrash: () => call<{ freed: number }>('POST', '/api/storage/trash'),
  saveCover: (id: string, picture: Blob) => call('PUT', `/api/projects/${id}/cover`, picture, { 'content-type': 'image/jpeg' }),
  projects: () => call<ProjectSummary[]>('GET', '/api/projects'),
  project: (id: string) => call<Project>('GET', `/api/projects/${id}`),
  saveProject: (p: Project) => call('PUT', `/api/projects/${p.id}`, p),
  removeProject: (id: string) => call('DELETE', `/api/projects/${id}`),
  transcribe: (clips: MediaClip[], language: string) => call<TranscribeJob>('POST', '/api/transcribe', { clips, language }),
  transcribeJob: (id: string) => call<TranscribeJob>('GET', `/api/transcribe/${id}`),
  cancelTranscribe: (id: string) => call('DELETE', `/api/transcribe/${id}`),
  startExport: () => call<{ id: string }>('POST', '/api/export'),
  exportChunk: (id: string, data: Uint8Array<ArrayBuffer>) => call('POST', `/api/export/${id}/chunk`, data, { 'content-type': 'application/octet-stream' }),
  finishExport: (id: string, project: Project, codec: string) => call<{ file: string; size: number; folder: string }>('POST', `/api/export/${id}/finish`, { project, codec }),
  cancelExport: (id: string) => call('DELETE', `/api/export/${id}`),
  reveal: (file: string) => call('POST', '/api/reveal', { file }),
}

export const mediaUrl = (id: string, part: 'file' | 'thumbs' | 'peaks' | Derived = 'file') => `/media/${id}/${part}`
