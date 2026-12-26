// Camera corrections for the drawing code. The camera path of a file is loaded once and kept.
import { fixAt, steady, type Fix } from '../../shared/motion.ts'
import type { Media, MediaClip, Motion } from '../../shared/types.ts'
import { mediaUrl } from '../api.ts'

const paths = new Map<string, Motion | Promise<Motion | null>>()
const fixes = new Map<string, Fix[]>()
const ready = (m: Media | undefined) => m?.derived?.motion?.status === 'ready'

async function load(id: string) {
  const res = await fetch(mediaUrl(id, 'motion'))
  const motion = res.ok ? ((await res.json()) as Motion) : null
  if (motion) paths.set(id, motion)
  else paths.delete(id)
  return motion
}

/** Loads the paths that the clips need. Resolves to true when something new has arrived. */
export async function loadMotion(clips: MediaClip[], media: Media[]) {
  const ids = new Set(clips.filter(c => c.steady !== undefined && ready(media.find(m => m.id === c.mediaId))).map(c => c.mediaId))
  const waiting = [...ids].filter(id => !paths.has(id) || paths.get(id) instanceof Promise)
  if (!waiting.length) return false
  await Promise.all(waiting.map(id => {
    if (!paths.has(id)) paths.set(id, load(id).catch(() => (paths.delete(id), null)))
    return paths.get(id)
  }))
  return true
}

const listFor = (clip: MediaClip) => {
  const motion = clip.steady === undefined ? undefined : paths.get(clip.mediaId)
  if (!motion || motion instanceof Promise) return null
  const key = `${clip.mediaId}:${clip.steady!.toFixed(2)}`
  let list = fixes.get(key)
  if (!list) {
    if (fixes.size > 40) fixes.clear()
    fixes.set(key, (list = steady(motion, clip.steady!)))
  }
  return { list, fps: motion.fps }
}

export function fixFor(clip: MediaClip, source: number): Fix | null {
  const found = listFor(clip)
  return found && fixAt(found.list, found.fps, source)
}

/** Largest zoom within a stretch of the file. */
export function zoomOf(clip: MediaClip, from: number, to: number) {
  const found = listFor(clip)
  if (!found) return null
  return found.list.slice(Math.max(0, Math.floor(from * found.fps)), Math.ceil(to * found.fps) + 1).reduce((n, f) => Math.max(n, f.scale), 1)
}
