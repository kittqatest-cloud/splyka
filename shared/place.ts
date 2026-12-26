// Where a clip stands on the frame at a moment, with everything that moves it: its own keys, the smoothed camera and a tracked object.
import { applyFix, undoFix, type Fix } from './motion.ts'
import { clamp, clipEnd, frameSize, isActive, sourceEnd, sourceTime, transformAt } from './timeline.ts'
import type { Clip, MediaClip, Project, Tracking, Transform } from './types.ts'

/** Place of a clip on the frame, in pixels. */
export interface Box {
  cx: number
  cy: number
  width: number
  height: number
  rotation: number
}

/** What the drawing side knows and the project does not. */
export interface Helpers {
  /** Camera correction for a frame of the file, if the clip has it. */
  fix: (clip: MediaClip, source: number) => Fix | null
  /** Moment of the file for the picture that is really shown. */
  shown?: (clip: MediaClip) => number | undefined
}

export function mediaBox(clip: Pick<MediaClip, 'fit'>, at: Transform, W: number, H: number, width: number, height: number): Box {
  const fit = clip.fit === 'cover' ? Math.max(W / width, H / height) : Math.min(W / width, H / height)
  const k = fit * at.scale
  return { cx: W / 2 + at.x * W, cy: H / 2 + at.y * H, width: width * k, height: height * k, rotation: at.rotation }
}

type Four = [number, number, number, number]

/** Box of the object at a moment of the file: centre x and y, width and height. `sigma` smooths it over time, in seconds. */
export function objectAt(track: Tracking, s: number, sigma = 0): Four {
  const n = track.boxes.length / 4
  const place = (s - track.from) / track.step
  const read = (i: number): Four => {
    const v = clamp(i, 0, n - 1)
    const a = Math.floor(v)
    const b = Math.min(n - 1, a + 1)
    const part = (k: number) => track.boxes[a * 4 + k] + (track.boxes[b * 4 + k] - track.boxes[a * 4 + k]) * (v - a)
    return [part(0), part(1), part(2), part(3)]
  }
  if (!sigma) return read(place)
  const reach = Math.ceil((sigma * 2.5) / track.step)
  const sum: Four = [0, 0, 0, 0]
  let total = 0
  for (let k = -reach; k <= reach; k++) {
    const w = Math.exp(-((k * track.step) ** 2) / (2 * sigma * sigma))
    read(place + k).forEach((v, i) => (sum[i] += v * w))
    total += w
  }
  return sum.map(v => v / total) as Four
}

/** Offset in pixels of a point of the picture from the centre of its box, with the mirror and the turn. */
function offset(clip: MediaClip, box: Box, x: number, y: number): [number, number] {
  const a = (box.rotation * Math.PI) / 180
  const u = x * box.width * (clip.flipX ? -1 : 1)
  const v = y * box.height
  return [u * Math.cos(a) - v * Math.sin(a), u * Math.sin(a) + v * Math.cos(a)]
}

const momentOf = (clip: MediaClip, t: number, tools: Helpers) => tools.shown?.(clip) ?? sourceTime(clip, clamp(t, clip.start, clipEnd(clip)))

function centred(clip: MediaClip, at: Transform, t: number, W: number, H: number, tools: Helpers): Transform {
  const track = clip.tracking!
  const s = momentOf(clip, t, tools)
  let [x, y] = objectAt(track, s, 0.45)
  const fix = tools.fix(clip, s)
  if (fix) [x, y] = applyFix(fix, x, y, track.aspect)
  const box = mediaBox(clip, at, W, H, track.aspect, 1)
  const [px, py] = offset(clip, box, x, y)
  // The frame never leaves the picture. Along a side where the picture is not larger than the frame nothing moves.
  const move = (v: number, p: number, side: number, frame: number) => (side > frame + 0.5 ? clamp(v * frame - p, (frame - side) / 2, (side - frame) / 2) / frame : v)
  return { ...at, x: move(at.x, px, box.width, W), y: move(at.y, py, box.height, H) }
}

/** The clip that carries the tracking: the one on screen now, or else the nearest in time. */
export function hostOf(project: Project, id: string, t: number): MediaClip | undefined {
  const all = project.tracks.flatMap(track => track.clips.filter((c): c is MediaClip => c.type === 'media' && c.tracking?.id === id))
  const away = (c: Clip) => (isActive(c, t) ? 0 : Math.max(c.start - t, t - clipEnd(c), 1e-9))
  return all.sort((a, b) => away(a) - away(b))[0]
}

/** Centre of the object on the frame, as an offset from the centre of the frame in shares of the frame, and its width as a share of the shorter side. */
export function objectOnFrame(project: Project, host: MediaClip, t: number, tools: Helpers) {
  const { width: W, height: H } = frameSize(project.aspect, 1080)
  const track = host.tracking!
  const at = ownPlace(project, host, t, tools)
  const s = momentOf(host, t, tools)
  let [x, y, width] = objectAt(track, s)
  const fix = tools.fix(host, s)
  if (fix) {
    ;[x, y] = applyFix(fix, x, y, track.aspect)
    width *= fix.scale
  }
  const box = mediaBox(host, at, W, H, track.aspect, 1)
  const [px, py] = offset(host, box, x, y)
  return { x: at.x + px / W, y: at.y + py / H, width: (width * box.width) / Math.min(W, H) }
}

function ownPlace(project: Project, clip: Clip, t: number, tools: Helpers): Transform {
  const at = transformAt(clip, t - clip.start)
  if (clip.type !== 'media' || !clip.centred || !clip.tracking) return at
  const { width, height } = frameSize(project.aspect, 1080)
  return centred(clip, at, t, width, height, tools)
}

/** How much a following clip grows together with its object. */
export const growth = (clip: Clip, width: number) => (clip.follow?.size ? clamp(width / clip.follow.size, 0.05, 20) : 1)

/** Offsets from an object use the shorter side in both directions, so they stay in proportion when the frame changes its shape. */
export function offsetUnits(project: Pick<Project, 'aspect'>): [number, number] {
  const { width, height } = frameSize(project.aspect, 1080)
  const short = Math.min(width, height)
  return [short / width, short / height]
}

export function placeAt(project: Project, clip: Clip, t: number, tools: Helpers): Transform {
  const at = ownPlace(project, clip, t, tools)
  const host = clip.follow && hostOf(project, clip.follow.id, t)
  if (!host || host.id === clip.id) return at
  const object = objectOnFrame(project, host, t, tools)
  const k = growth(clip, object.width)
  const [ux, uy] = offsetUnits(project)
  return { ...at, x: object.x + at.x * k * ux, y: object.y + at.y * k * uy, scale: at.scale * k }
}

/** Turns a point of the frame (shares, centre 0) into a point of the picture of a clip. */
export function toPicture(project: Project, clip: MediaClip, t: number, x: number, y: number, aspect: number, tools: Helpers): [number, number] {
  const { width: W, height: H } = frameSize(project.aspect, 1080)
  const at = placeAt(project, clip, t, tools)
  const box = mediaBox(clip, at, W, H, aspect, 1)
  const a = (box.rotation * Math.PI) / 180
  const dx = (x - at.x) * W
  const dy = (y - at.y) * H
  const u = ((dx * Math.cos(a) + dy * Math.sin(a)) / box.width) * (clip.flipX ? -1 : 1)
  const v = (dy * Math.cos(a) - dx * Math.sin(a)) / box.height
  const fix = tools.fix(clip, momentOf(clip, t, tools))
  return fix ? undoFix(fix, u, v, aspect) : [u, v]
}

/** Puts another file in the place of the current one. `from` is the moment of the old file at which the new one begins. */
export function replaceFile(clip: MediaClip, mediaId: string, from: number, duration: number): MediaClip | null {
  if (clip.kind !== 'image' && (clip.offset < from - 0.02 || sourceEnd(clip) > from + duration + 0.05)) return null
  return {
    ...clip, mediaId, larger: undefined,
    offset: Math.max(0, clip.offset - from),
    ...(clip.curve ? { curve: clip.curve.map(p => ({ ...p, s: p.s - from })) } : {}),
    ...(clip.tracking ? { tracking: { ...clip.tracking, from: clip.tracking.from - from } } : {}),
  }
}
