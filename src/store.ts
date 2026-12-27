import { create } from 'zustand'
import { growth, hostOf, objectOnFrame, offsetUnits, replaceFile } from '../shared/place.ts'
import {
  captionTimings, changeSpeed, clamp, clipEnd, findClip, freeStart, groupWords, moveKeys, previousClip, projectDuration, retimeWords, rippleDelete,
  setEase, setValue, snapToFrame, sortClips, sourceEnd, splitClip, uid,
} from '../shared/timeline.ts'
import { enlargedFps, type SmoothPlan } from '../shared/smooth.ts'
import type { Animated, Clip, Derived, Ease, ImportResult, Media, MediaClip, Project, SpeedPoint, TextClip, TextStyle, Track, Transform, Transition, Word } from '../shared/types.ts'
import { api } from './api.ts'
import { onPhone } from './device.ts'
import { player } from './engine/player.ts'
import { fixFor } from './engine/steady.ts'
import { wantedParts } from './parts.ts'
import { baseTransform } from './presets.ts'

export type Panel = 'media' | 'text' | 'captions' | 'voice'
export interface Notice {
  text: string
  action?: { label: string; run: () => void }
}
export type ClipTab = 'frame' | 'color' | 'speed' | 'sound' | 'join'
type Edit = (p: Project) => Project

interface State {
  project: Project | null
  media: Media[]
  selection: string[]
  past: Project[]
  future: Project[]
  panel: Panel
  /** Page of the settings of a clip. */
  tab: ClipTab
  zoom: number
  snapping: boolean
  saved: boolean
  notice: Notice | null
  storageOpen: boolean
  uploads: { id: string; name: string; progress: number }[]
  /** On a narrow screen the panels open over the timeline, one at a time. */
  sheet: 'panel' | 'settings' | null
  /** Clip on which the user is about to draw a box around an object. */
  picking: string | null
  /** Search for the object that is running now. */
  tracking: { clipId: string; jobId: string; progress: number } | null
}

export const useStore = create<State>(() => ({
  project: null, media: [], selection: [], past: [], future: [], panel: 'media', tab: 'frame', zoom: 60, snapping: true, saved: true, notice: null, storageOpen: false, uploads: [], sheet: null, picking: null, tracking: null,
}))
const get = useStore.getState
const set = useStore.setState

let noticeTimer = 0
export function notify(text: string, action?: Notice['action']) {
  set({ notice: { text, action } })
  clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => set({ notice: null }), action ? 12000 : 6000)
}
export const report = (error: unknown) => notify(error instanceof Error ? error.message : String(error))

// History. Changes with the same key inside one gesture become a single undo step.
let gesture = 0
let lastKey = ''
window.addEventListener('pointerdown', () => gesture++, true)

/** With `whole` every step of a gesture starts from the project before the gesture, so going there and back loses nothing. */
export function edit(fn: Edit, key?: string, whole = false) {
  const { project, past } = get()
  if (!project) return
  const full = key ? `${key}#${gesture}` : ''
  const merge = full !== '' && full === lastKey
  const next = fn(merge && whole ? past.at(-1)! : project)
  if (next === project) return
  lastKey = full
  set({ project: { ...next, updatedAt: Date.now() }, past: merge ? past : [...past.slice(-199), project], future: [], saved: false })
}

function travel(from: 'past' | 'future') {
  const { project, past, future } = get()
  const target = from === 'past' ? past.at(-1) : future.at(-1)
  if (!project || !target) return
  lastKey = ''
  set({
    project: target, saved: false,
    past: from === 'past' ? past.slice(0, -1) : [...past, project],
    future: from === 'past' ? [...future, project] : future.slice(0, -1),
  })
  prune()
}
export const undo = () => travel('past')
export const redo = () => travel('future')

const prune = () => set(s => ({ selection: s.selection.filter(id => s.project && findClip(s.project, id)) }))

// Autosave
let saveTimer = 0
/** Version of the project on the computer that the changes here are made to. */
let base = 0
let saving = Promise.resolve()
const save = () => (saving = saving.then(async () => {
  const { project, saved } = get()
  if (!project || saved) return
  try {
    await api.saveProject(project, base)
    base = project.updatedAt
    if (get().project === project) set({ saved: true })
  } catch (error) {
    if ((error as { status?: number }).status === 409) return void (await reload('Проект меняли на другом устройстве. Открыта последняя версия, ваша последняя правка не сохранилась.').catch(report))
    report(error)
    saveTimer = window.setTimeout(save, 4000)
  }
}))

/** Takes the version that another device has saved. */
async function reload(text?: string) {
  const id = get().project?.id
  if (!id) return
  const [project, media] = await Promise.all([api.project(id), api.media()])
  if (get().project?.id !== id) return
  base = project.updatedAt
  lastKey = ''
  set(s => ({ project, media, saved: true, past: [], future: [], picking: null, selection: s.selection.filter(c => findClip(project, c)) }))
  if (text) notify(text)
}
setInterval(async () => {
  const { project, saved } = get()
  if (!project || !saved || document.hidden || player.playing) return
  const version = await api.projectVersion(project.id).catch(() => null)
  // A change made here while the answer was on its way goes first.
  if (version && version.updatedAt !== base && get().saved && get().project === project) await reload().catch(() => {})
}, 3000)
useStore.subscribe((s, old) => {
  if (s.project !== old.project || s.media !== old.media) player.setProject(s.project, s.media)
  if (s.project === old.project) return
  if (!s.saved) {
    clearTimeout(saveTimer)
    saveTimer = window.setTimeout(save, 500)
  }
})
window.addEventListener('beforeunload', e => {
  if (get().saved) return
  void save()
  e.preventDefault()
})

/** Saves at once instead of waiting for the autosave. */
export const saveNow = () => {
  clearTimeout(saveTimer)
  return save()
}

// Projects
const newTrack = (kind: Track['kind'], extra: Partial<Track> = {}): Track => ({
  id: uid(), kind, name: { video: 'Видео', audio: 'Звук', text: 'Текст' }[kind], muted: false, hidden: false, clips: [], ...extra,
})

export async function createProject(aspect: Project['aspect']) {
  const now = Date.now()
  const date = new Date(now).toLocaleDateString('ru', { day: 'numeric', month: 'long' })
  const project: Project = {
    id: uid(), name: `Ролик ${date}`, aspect, fps: 30, background: '#000000',
    tracks: [newTrack('video'), newTrack('audio')], createdAt: now, updatedAt: now,
  }
  await api.saveProject(project)
  location.hash = `#/p/${project.id}`
}

export async function openProject(id: string) {
  const [project, media] = await Promise.all([api.project(id), api.media()])
  lastKey = ''
  base = project.updatedAt
  set({ project, media, selection: [], past: [], future: [], saved: true, panel: 'media', picking: null })
  takeLarger()
  watchMedia()
}

/** Keeps the frame on the screen as the picture of the project on the home page. */
async function saveCover() {
  const { project } = get()
  const canvas = document.querySelector<HTMLCanvasElement>('.frame canvas')
  if (!project || !canvas || !project.tracks.some(t => t.clips.length)) return
  const small = document.createElement('canvas')
  const k = 480 / Math.max(canvas.width, canvas.height)
  small.width = Math.round(canvas.width * k)
  small.height = Math.round(canvas.height * k)
  const ctx = small.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(canvas, 0, 0, small.width, small.height)
  const blob = await new Promise<Blob | null>(done => small.toBlob(done, 'image/jpeg', 0.85))
  if (blob) await api.saveCover(project.id, blob)
}

/** Back to the projects. The cover is taken while the picture is still on the screen. */
export async function leaveProject() {
  await saveCover().catch(() => {})
  location.hash = ''
}

export async function closeProject() {
  await saveNow()
  stopTracking()
  set({ project: null, picking: null, selection: [], past: [], future: [], saved: true })
}

// Media
let watching = false
async function watchMedia() {
  if (watching) return
  watching = true
  try {
    while (get().media.some(m => m.status === 'processing' || Object.values(m.derived ?? {}).some(d => d.status === 'processing'))) {
      await new Promise(r => setTimeout(r, 500))
      set({ media: await api.media() })
      takeLarger()
    }
  } catch (error) {
    report(error)
  } finally {
    watching = false
  }
}

const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} ГБ` : `${Math.round(bytes / 1e6)} МБ`)
export const openStorage = () => set({ storageOpen: true })

/** Shows imported files and tells about copies, which take disk space twice. */
function accept(results: ImportResult[]) {
  const known = new Set(get().media.map(m => m.id))
  const fresh = results.map(r => r.media).filter((m, i, all) => !known.has(m.id) && all.findIndex(x => x.id === m.id) === i)
  set(s => ({ media: [...s.media, ...fresh] }))
  void watchMedia()
  const copied = results.reduce((n, r) => n + r.copied, 0)
  const twice = results.filter(r => r.existed)
  if (copied > 50e6 && !onPhone)
    notify(`Сделана копия на ${size(copied)}. Чтобы не занимать место дважды, добавляйте файлы кнопкой «Добавить файлы».`, { label: 'Место на диске', run: openStorage })
  else if (twice.length) notify(twice.length === 1 ? `«${twice[0].media.name}» уже есть в медиатеке, вторая копия не создана.` : `Уже были в медиатеке: ${twice.length}. Вторые копии не созданы.`)
}

/** Opens the Windows file dialog: files from the same drive are added without a copy. */
export async function pickFiles() {
  accept(await api.pick())
}

export async function importFiles(files: File[]) {
  const results: ImportResult[] = []
  await Promise.all(files.map(async file => {
    const id = uid()
    set(s => ({ uploads: [...s.uploads, { id, name: file.name, progress: 0 }] }))
    try {
      results.push(await api.importMedia(file, progress => set(s => ({ uploads: s.uploads.map(u => (u.id === id ? { ...u, progress } : u)) }))))
    } catch (error) {
      report(error)
    } finally {
      set(s => ({ uploads: s.uploads.filter(u => u.id !== id) }))
    }
  }))
  accept(results)
}

/** Starts making a processed version unless it is already there. */
export async function derive(mediaId: string, kind: Derived) {
  try {
    const media = await api.derive(mediaId, kind)
    set(s => ({ media: s.media.map(m => (m.id === mediaId ? media : m)) }))
    void watchMedia()
  } catch (error) {
    report(error)
  }
}

/** Says the text and puts the recording on a sound track at the given moment. */
export async function speak(text: string, voice: string, speed: number, start: number) {
  const { media } = await api.speak(text, voice, speed)
  if (!mediaById(media.id)) set(s => ({ media: [...s.media, media] }))
  await watchMedia()
  while (mediaById(media.id)?.status === 'processing') await new Promise(r => setTimeout(r, 200))
  const ready = mediaById(media.id)
  if (ready?.status !== 'ready') throw new Error(ready?.error ?? 'Не удалось подготовить запись.')
  const free = get().project?.tracks.find(t => t.kind === 'audio' && Math.abs(freeStart(t, start, ready.duration) - start) < 0.02)
  addMedia(ready, { trackId: free?.id ?? null, start })
}

/** Changes the project without an undo step. */
const amend = (fn: Edit) => {
  const { project } = get()
  if (project) set({ project: { ...fn(project), updatedAt: Date.now() }, saved: false })
}
const eachClip = (p: Project, fn: (c: MediaClip) => MediaClip): Project =>
  ({ ...p, tracks: p.tracks.map(t => ({ ...t, clips: t.clips.map(c => (c.type === 'media' ? fn(c) : c)) })) })

/** Starts making a larger copy of the part of the file that the clip shows. */
export async function enlarge(clip: MediaClip, side: number) {
  try {
    const still = clip.kind === 'image'
    // A little spare on both sides lets the clip be trimmed a bit while the copy is being made.
    const from = still ? 0 : Math.max(0, clip.offset - 0.3)
    const media = await api.enlarge(clip.mediaId, from, still ? 0 : sourceEnd(clip) + 0.3, side, enlargedFps(clip, get().project!.fps))
    set(s => ({ media: [...s.media, media] }))
    amend(p => updateClip(p, clip.id, c => ({ ...c, larger: { mediaId: media.id, from } }) as Clip))
    void watchMedia()
  } catch (error) {
    report(error)
  }
}

/** Starts drawing the frames that the slowed clip is missing. */
export async function smooth(clip: MediaClip, plan: SmoothPlan) {
  try {
    const media = await api.smooth(clip.mediaId, plan)
    set(s => ({ media: [...s.media, media] }))
    amend(p => updateClip(p, clip.id, c => ({ ...c, larger: { mediaId: media.id, from: plan.from, how: 'smooth' } }) as Clip))
    void watchMedia()
  } catch (error) {
    report(error)
  }
}

export async function stopLarger(clip: MediaClip) {
  const id = clip.larger!.mediaId
  amend(p => eachClip(p, c => (c.larger?.mediaId === id ? { ...c, larger: undefined } : c)))
  set(s => ({ media: s.media.filter(m => m.id !== id) }))
  await api.removeMedia(id).catch(report)
}

/** Puts finished larger copies on the timeline. */
export function takeLarger() {
  const { project, media } = get()
  const waiting = project?.tracks.flatMap(t => t.clips.filter((c): c is MediaClip => c.type === 'media' && !!c.larger)) ?? []
  const settled = waiting.filter(c => media.find(m => m.id === c.larger!.mediaId)?.status !== 'processing')
  if (!settled.length) return
  const next = new Map<string, MediaClip>()
  for (const clip of settled) {
    const copy = media.find(m => m.id === clip.larger!.mediaId)
    const done = copy?.status === 'ready' ? replaceFile(clip, copy.id, clip.larger!.from, copy.duration) : null
    if (done) {
      next.set(clip.id, done)
      for (const kind of wantedParts(done)) void derive(done.mediaId, kind)
    } else if (copy?.status === 'ready') notify('Новая версия готова и лежит в медиатеке. Клип за это время стал длиннее, поэтому сам он не заменён.')
    else if (copy) notify(copy.error ?? 'Не удалось сделать новую версию.')
  }
  if (next.size) {
    edit(p => eachClip(p, c => next.get(c.id) ?? c))
    notify([...next.keys()].every(id => settled.find(c => c.id === id)!.larger!.how === 'smooth') ? 'Плавная версия готова и стоит на таймлайне.' : 'Улучшенная версия готова и стоит на таймлайне.')
  }
  // Undo brings back the old file and must not start all this again.
  const ids = new Set(settled.map(c => c.id))
  const clean = (p: Project) => eachClip(p, c => (c.larger && ids.has(c.id) ? { ...c, larger: undefined } : c))
  amend(clean)
  set(s => ({ past: s.past.map(clean) }))
}

// Following an object

/** Follows the object in the box (centre and size, shares of the picture) through the part of the file that the clip shows. */
export async function trackObject(clip: MediaClip, box: number[], at: number) {
  set({ picking: null })
  try {
    const job = await api.track(clip.mediaId, clip.offset - 1, sourceEnd(clip) + 1, at, box)
    set({ tracking: { clipId: clip.id, jobId: job.id, progress: 0 } })
    const mine = () => get().tracking?.jobId === job.id
    while (mine()) {
      await new Promise(r => setTimeout(r, 300))
      const now = await api.trackJob(job.id)
      if (!mine()) return
      if (now.status === 'error') throw new Error(now.error)
      if (now.status === 'done') {
        // The new path keeps the old name, so clips attached to the object stay attached.
        edit(p => updateClip(p, clip.id, c => (c.type === 'media' ? { ...c, tracking: { ...now.result!, id: c.tracking?.id ?? now.result!.id } } : c)))
        break
      }
      set({ tracking: { clipId: clip.id, jobId: job.id, progress: now.progress } })
    }
  } catch (error) {
    report(error)
  }
  set({ tracking: null })
}
export function stopTracking() {
  const job = get().tracking
  set({ tracking: null })
  if (job) api.cancelTrack(job.jobId).catch(report)
}

type Remap = (v: number) => number
const remap = (c: Clip, x: Remap, y: Remap): Clip => {
  const move = (prop: 'x' | 'y', fn: Remap) => (c.keys?.[prop] ? { [prop]: c.keys[prop].map(k => ({ ...k, v: fn(k.v) })) } : {})
  return { ...c, transform: { ...c.transform, x: x(c.transform.x), y: y(c.transform.y) }, ...(c.keys ? { keys: { ...c.keys, ...move('x', x), ...move('y', y) } } : {}) }
}

/** Ties a clip to a tracked object, or frees it. At the playhead the clip stays where it is. */
export function attach(id: string, trackingId: string | null) {
  edit(p => updateClip(p, id, c => {
    const t = c.start + clipTime(c)
    const [ux, uy] = offsetUnits(p)
    const find = (name: string | undefined | null) => {
      const host = name ? hostOf(p, name, t) : undefined
      return host && objectOnFrame(p, host, t, { fix: fixFor })
    }
    let next: Clip = { ...c, follow: undefined }
    const old = find(c.follow?.id)
    if (old) {
      const k = growth(c, old.width)
      next = remap(next, v => old.x + v * k * ux, v => old.y + v * k * uy)
      next = c.keys?.scale ? { ...next, keys: { ...next.keys, scale: c.keys.scale.map(key => ({ ...key, v: key.v * k })) } } : { ...next, transform: { ...next.transform, scale: c.transform.scale * k } }
    }
    const object = find(trackingId)
    return object ? { ...remap(next, v => (v - object.x) / ux, v => (v - object.y) / uy), follow: { id: trackingId!, size: object.width } } : next
  }))
}
/** Lets the clip grow with its object or not. At the playhead nothing changes. */
export const followSize = (id: string, on: boolean) => edit(p => updateClip(p, id, c => {
  const t = c.start + clipTime(c)
  const host = c.follow && hostOf(p, c.follow.id, t)
  if (!host) return c
  const { width } = objectOnFrame(p, host, t, { fix: fixFor })
  const k = growth(c, width)
  const next = remap(c, v => v * k, v => v * k)
  return { ...next, transform: { ...next.transform, scale: c.transform.scale * k }, follow: { id: c.follow!.id, ...(on ? { size: width } : {}) } }
}))

export async function removeMedia(id: string) {
  if (get().project?.tracks.some(t => t.clips.some(c => c.type === 'media' && c.mediaId === id)))
    return notify('Файл стоит на таймлайне. Сначала удалите его клипы.')
  await api.removeMedia(id).then(() => set(s => ({ media: s.media.filter(m => m.id !== id) })), report)
}

export const mediaById = (id: string) => get().media.find(m => m.id === id)

// Tracks and clips
export const updateTrack = (p: Project, id: string, fn: (t: Track) => Track): Project => ({ ...p, tracks: p.tracks.map(t => (t.id === id ? fn(t) : t)) })
export const updateClip = (p: Project, id: string, fn: (c: Clip, t: Track) => Clip): Project => ({
  ...p, tracks: p.tracks.map(t => (t.clips.some(c => c.id === id) ? { ...t, clips: t.clips.map(c => (c.id === id ? fn(c, t) : c)) } : t)),
})

function insertTrack(p: Project, track: Track): Project {
  if (track.kind === 'audio') return { ...p, tracks: [...p.tracks, track] }
  const at = track.kind === 'text' ? 0 : p.tracks.findIndex(t => t.kind !== 'text')
  return { ...p, tracks: p.tracks.toSpliced(at < 0 ? p.tracks.length : at, 0, track) }
}
export const addTrack = (kind: Track['kind']) => edit(p => insertTrack(p, newTrack(kind)))
export const removeTrack = (id: string) => {
  edit(p => ({ ...p, tracks: p.tracks.filter(t => t.id !== id) }))
  prune()
}
export const toggleTrack = (id: string, key: 'muted' | 'hidden') => edit(p => updateTrack(p, id, t => ({ ...t, [key]: !t[key] })))

export const trackKindFor = (kind: Media['kind']): Track['kind'] => (kind === 'audio' ? 'audio' : 'video')

/** Without a place, a video goes to the end of the lowest video track and a sound to the playhead. */
export function addMedia(media: Media, place?: { trackId: string | null; start: number }) {
  if (media.status !== 'ready') return
  const clip: MediaClip = {
    id: uid(), type: 'media', kind: media.kind, mediaId: media.id, start: 0, duration: media.duration, offset: 0, speed: 1, volume: 1,
    fit: 'contain', flipX: false, fadeIn: 0, fadeOut: 0, transform: baseTransform(),
  }
  const kind = trackKindFor(media.kind)
  edit(p => {
    let track = place ? p.tracks.find(t => t.id === place.trackId && t.kind === kind) : p.tracks.findLast(t => t.kind === kind)
    if (!track) {
      track = newTrack(kind)
      p = insertTrack(p, track)
    }
    const wanted = place ? place.start : kind === 'video' ? Math.max(0, ...track.clips.map(clipEnd)) : player.time
    const start = freeStart(track, snapToFrame(wanted, p.fps), clip.duration)
    return updateTrack(p, track.id, t => ({ ...t, clips: sortClips([...t.clips, { ...clip, start }]) }))
  })
  set({ selection: [clip.id], sheet: null })
}

export function addText(style: TextStyle, text: string) {
  const clip: TextClip = {
    id: uid(), type: 'text', text, style, start: snapToFrame(player.time, get().project!.fps), duration: 3,
    fadeIn: 0, fadeOut: 0, transform: baseTransform(),
  }
  edit(p => {
    const free = p.tracks.find(t => t.kind === 'text' && !t.captions && freeStart(t, clip.start, clip.duration) === clip.start)
    if (free) return updateTrack(p, free.id, t => ({ ...t, clips: sortClips([...t.clips, clip]) }))
    return insertTrack(p, newTrack('text', { clips: [clip] }))
  })
  set({ selection: [clip.id], sheet: null })
  // The first frames of an animated title are empty, so the playhead moves to where it is visible.
  if (!player.playing) player.seek(clip.start + 0.5)
}

/** Moves clips by the same time. A single clip may also change its track; null makes a new one. */
export function moveClips(ids: string[], delta: number, trackId?: string | null) {
  edit(p => {
    if (ids.length === 1) {
      const found = findClip(p, ids[0])
      if (!found) return p
      const { track, clip } = found
      let target = trackId === undefined ? track : p.tracks.find(t => t.id === trackId)
      if (!target || target.kind !== track.kind) {
        target = newTrack(track.kind, track.captions ? { captions: true, name: track.name } : {})
        p = insertTrack(p, target)
      }
      const start = freeStart(target, snapToFrame(clip.start + delta, p.fps), clip.duration, ids)
      if (start === clip.start && target.id === track.id) return p
      p = updateTrack(p, track.id, t => ({ ...t, clips: t.clips.filter(c => c.id !== clip.id) }))
      return updateTrack(p, target.id, t => ({ ...t, clips: sortClips([...t.clips, { ...clip, start }]) }))
    }
    const moving = p.tracks.flatMap(t => t.clips.filter(c => ids.includes(c.id)))
    const by = snapToFrame(Math.max(delta, -Math.min(...moving.map(c => c.start))), p.fps)
    if (!by) return p
    const fits = p.tracks.every(t => {
      const rest = t.clips.filter(c => !ids.includes(c.id))
      return t.clips.filter(c => ids.includes(c.id)).every(c => rest.every(r => c.start + by >= clipEnd(r) - 1e-6 || clipEnd(c) + by <= r.start + 1e-6))
    })
    if (!fits) {
      notify('Группа не помещается: на пути стоят другие клипы.')
      return p
    }
    return { ...p, tracks: p.tracks.map(t => ({ ...t, clips: sortClips(t.clips.map(c => (ids.includes(c.id) ? { ...c, start: c.start + by } : c))) })) }
  })
}

export function splitAtPlayhead() {
  const { project, selection } = get()
  if (!project) return
  const t = snapToFrame(player.time, project.fps)
  const under = project.tracks.flatMap(track => track.clips).filter(c => t > c.start && t < clipEnd(c))
  const chosen = under.filter(c => selection.includes(c.id))
  // With nothing chosen the cut goes to the top picture, and to the sound only where there is no picture.
  const media = under.filter((c): c is MediaClip => c.type === 'media')
  const targets = chosen.length ? chosen : (media.find(c => c.kind !== 'audio') ? [media.find(c => c.kind !== 'audio')!] : media)
  const parts = new Map(targets.flatMap(c => {
    const pair = splitClip(c, t)
    return pair ? [[c.id, pair] as const] : []
  }))
  if (!parts.size) return notify('Под курсором нет клипа, который можно разрезать.')
  edit(p => ({ ...p, tracks: p.tracks.map(track => ({ ...track, clips: track.clips.flatMap(c => parts.get(c.id) ?? [c]) })) }))
  set({ selection: [...parts.values()].map(pair => pair[1].id) })
}

export function removeSelected(ripple: boolean) {
  const { selection } = get()
  if (!selection.length) return
  edit(p => ({
    ...p,
    tracks: p.tracks.map(t => {
      if (!t.clips.some(c => selection.includes(c.id))) return t
      return ripple ? rippleDelete(t, selection) : { ...t, clips: t.clips.filter(c => !selection.includes(c.id)) }
    }),
  }))
  set({ selection: [] })
}

export function duplicateSelected() {
  const { project, selection } = get()
  const added: string[] = []
  if (!project || !selection.length) return
  edit(p => ({
    ...p,
    tracks: p.tracks.map(track => {
      let next = track
      for (const clip of track.clips.filter(c => selection.includes(c.id))) {
        const copy = { ...clip, id: uid(), start: freeStart(next, clipEnd(clip), clip.duration), ...(clip.type === 'media' ? { transition: undefined } : {}) }
        added.push(copy.id)
        next = { ...next, clips: sortClips([...next.clips, copy]) }
      }
      return next
    }),
  }))
  set({ selection: added })
}

/** On a captions track, position and style belong to the whole track. */
const siblings = (p: Project, id: string, fn: (c: Clip) => Clip): Project => {
  const found = findClip(p, id)
  if (!found) return p
  if (!found.track.captions) return updateClip(p, id, fn)
  return updateTrack(p, found.track.id, t => ({ ...t, clips: t.clips.map(fn) }))
}
/** Place of the playhead inside a clip, on a frame and never outside. */
export const clipTime = (c: Clip) => clamp(snapToFrame(player.time, get().project?.fps ?? 30) - c.start, 0, c.duration)
const setValues = (c: Clip, change: Partial<Record<Animated, number>>) =>
  (Object.entries(change) as [Animated, number][]).reduce((next, [prop, v]) => setValue(next, prop, v, clipTime(c)), c)

export const setTransform = (id: string, change: Partial<Transform>, key = 'transform') => edit(p => siblings(p, id, c => setValues(c, change)), `${key}:${id}`)
export const setVolume = (id: string, volume: number) => edit(p => updateClip(p, id, c => setValues(c, { volume })), `volume:${id}`)
export const resetTransform = (id: string) => edit(p => siblings(p, id, c => ({ ...c, transform: baseTransform(), keys: c.keys?.volume && { volume: c.keys.volume } })))
export const changeClip = (id: string, fn: (c: Clip) => Clip) => edit(p => updateClip(p, id, fn))
export const easeKeys = (id: string, local: number, ease: Ease) => changeClip(id, c => setEase(c, local, ease))
export const dragKeys = (id: string, from: number, to: number) => edit(p => updateClip(p, id, c => moveKeys(c, from, to)), `keys:${id}`, true)
export const setStyle = (id: string, change: Partial<TextStyle>) =>
  edit(p => siblings(p, id, c => (c.type === 'text' ? { ...c, style: { ...c.style, ...change } } : c)), `style:${id}:${Object.keys(change)}`)
export const setClip = (id: string, change: Partial<MediaClip>, part = '') =>
  edit(p => updateClip(p, id, c => ({ ...c, ...change }) as Clip), `clip:${id}:${Object.keys(change)}${part}`)
export const setPace = (id: string, pace: number | SpeedPoint[]) =>
  edit(p => updateClip(p, id, (c, t) => (c.type === 'media' ? changeSpeed(t, c, pace) : c)), `speed:${id}`, true)
/** Puts the same transition on every joint of the track. */
export const setAllTransitions = (trackId: string, transition: Transition) =>
  edit(p => updateTrack(p, trackId, t => ({ ...t, clips: t.clips.map(c => (c.type === 'media' && previousClip(t, c) ? { ...c, transition } : c)) })))
export const setText = (id: string, text: string) =>
  edit(p => updateClip(p, id, c => (c.type === 'text' ? { ...c, text, ...(c.words ? { words: retimeWords(c.words, text) } : {}) } : c)), `text:${id}`)
export const setProject = (change: Partial<Project>) => edit(p => ({ ...p, ...change }), `project:${Object.keys(change)}`)

/** Puts recognised words on the captions track. Old captions are replaced only between `from` and `to`. */
export function placeCaptions(words: Word[], perCaption: number, style: TextStyle, from: number, to: number) {
  const timed = captionTimings(groupWords(words, perCaption, perCaption * 9))
  const old = get().project?.tracks.find(t => t.captions)
  const sample = old?.clips[0] as TextClip | undefined
  const transform = sample?.transform ?? { ...baseTransform(), y: 0.32 }
  const kept = old?.clips.filter(c => clipEnd(c) <= from + 1e-6 || c.start >= to - 1e-6) ?? []
  const added: TextClip[] = timed.map(c => ({ ...c, id: uid(), type: 'text', style: sample?.style ?? style, transform, fadeIn: 0, fadeOut: 0, duration: Math.min(c.duration, to - c.start) }))
  edit(p => insertTrack({ ...p, tracks: p.tracks.filter(t => t.id !== old?.id) }, newTrack('text', { captions: true, name: 'Субтитры', clips: sortClips([...kept, ...added]) })))
  set({ selection: [], sheet: null })
}

export const duration = () => (get().project ? projectDuration(get().project!) : 0)
if (import.meta.env.DEV || location.search.includes('debug')) Object.assign(window, { skleyka: { useStore, player } })
