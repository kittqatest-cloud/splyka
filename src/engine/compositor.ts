// Draws one frame of the project. The preview and the export both use it, so they give the same picture.
import { cropped, mediaBox, objectAt, placeAt, type Box, type Helpers } from '../../shared/place.ts'
import { clamp, clipEnd, fadeLevel, isActive, isShown, sourceTime, transitionAt } from '../../shared/timeline.ts'
import type { Clip, MediaClip, Project, TextClip, Transform } from '../../shared/types.ts'
import { applyEffects, hasLook } from './effects.ts'
import { fixFor } from './steady.ts'
import { drawTransition } from './transitions.ts'

export type Ctx = CanvasRenderingContext2D
export interface Source {
  image: CanvasImageSource
  width: number
  height: number
  /** Moment of the file for this picture. Moving corrections have to match the very frame that is shown. */
  time?: number
}
export type SourceFor = (clip: MediaClip) => Source | null

const pictureTracks = (project: Project) => project.tracks.filter(track => !track.hidden && track.kind !== 'audio').toReversed()

/** Clips visible at the moment, bottom first. During a transition both of its clips are here. */
export function visibleClips(project: Project, t: number): Clip[] {
  return pictureTracks(project).flatMap(track => track.clips.filter(c => isShown(track, c, t)))
}

export function drawFrame(ctx: Ctx, W: number, H: number, project: Project, t: number, sourceFor: SourceFor) {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.fillStyle = project.background
  ctx.fillRect(0, 0, W, H)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  // One clip may be asked for several times: by itself and by the clips that follow its object.
  const taken = new Map<string, Source | null>()
  const source = (clip: MediaClip) => {
    if (!taken.has(clip.id)) taken.set(clip.id, sourceFor(clip))
    return taken.get(clip.id)!
  }
  const scene: Scene = { project, W, H, t, source, tools: { fix: fixFor, shown: clip => source(clip)?.time } }
  if (project.backdrop === 'blur') drawBackdrop(ctx, scene)
  for (const track of pictureTracks(project)) {
    const change = transitionAt(track, t)
    if (change)
      drawTransition(ctx, W, H, change.type, change.direction, change.progress,
        layer => drawClip(layer, { ...change.from, fadeOut: 0 }, scene),
        layer => drawClip(layer, { ...change.to, fadeIn: 0 }, scene))
    else for (const clip of track.clips) if (isActive(clip, t)) drawClip(ctx, clip, scene)
  }
}

interface Scene {
  project: Project
  W: number
  H: number
  t: number
  source: SourceFor
  tools: Helpers
}

const soft = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: 512, height: 512 }))
/** Fills the empty part of the frame with the lowest picture, enlarged and blurred. */
function drawBackdrop(ctx: Ctx, { project, W, H, t, source }: Scene) {
  for (const track of pictureTracks(project)) {
    const change = transitionAt(track, t)
    const clips = change ? [change.from, change.to] : track.clips.filter(c => isActive(c, t))
    // A sticker or a small picture in a corner is no background.
    const shown = clips.filter((c): c is MediaClip => c.type === 'media' && !c.cutout && !c.key && c.transform.scale > 0.6)
    if (!shown.length) continue
    // Doubling a tiny picture several times makes a soft blur in every browser, and it costs almost nothing.
    const long = 24
    const [w, h] = W > H ? [long, Math.max(4, Math.round((long * H) / W))] : [Math.max(4, Math.round((long * W) / H)), long]
    shown.forEach((clip, i) => {
      const picture = source(clip)
      if (!picture?.width) return
      const k = Math.max(w / picture.width, h / picture.height)
      const [cw, ch] = [w / k, h / k]
      let [from, to] = [soft[0], soft[1]]
      const draw = (canvas: HTMLCanvasElement) => {
        const c = canvas.getContext('2d')!
        c.imageSmoothingEnabled = true
        c.imageSmoothingQuality = 'high'
        return c
      }
      draw(from).drawImage(picture.image, (picture.width - cw) / 2, (picture.height - ch) / 2, cw, ch, 0, 0, w, h)
      let k2 = 1
      for (; k2 < 16; k2 *= 2) {
        draw(to).drawImage(from, 0, 0, w * k2, h * k2, 0, 0, w * k2 * 2, h * k2 * 2)
        ;[from, to] = [to, from]
      }
      ctx.globalAlpha = change && i === 1 ? change.progress : 1
      // The outermost points have mixed with what lay around the small picture.
      ctx.drawImage(from, k2 / 2, k2 / 2, (w - 1) * k2, (h - 1) * k2, 0, 0, W, H)
    })
    ctx.globalAlpha = 0.35
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, W, H)
    ctx.globalAlpha = 1
    return
  }
}

const plate = document.createElement('canvas')
/** Always the same size: the browser keeps very small canvases out of the graphics card, and then every frame is slow. */
const tiny = document.createElement('canvas')
tiny.width = tiny.height = 512

/** Smooths the camera and covers the tracked object. The result lives until the next call. */
function prepare(source: Source, clip: MediaClip, box: Box, t: number): Source {
  const moment = source.time ?? sourceTime(clip, t)
  const fix = fixFor(clip, moment)
  const cover = clip.tracking && clip.cover
  if (!fix && !cover) return source
  const k = Math.min(1, Math.max(box.width, 64) / source.width)
  const w = Math.max(1, Math.round(source.width * k))
  const h = Math.max(1, Math.round(source.height * k))
  if (plate.width !== w || plate.height !== h) Object.assign(plate, { width: w, height: h })
  const ctx = plate.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, w, h)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.translate(w / 2, h / 2)
  if (fix) {
    ctx.translate(fix.x * w, fix.y * w)
    ctx.rotate(fix.angle)
    ctx.scale(fix.scale, fix.scale)
  }
  ctx.drawImage(source.image, -w / 2, -h / 2, w, h)
  if (cover) {
    const [x, y, bw, bh] = objectAt(clip.tracking!, moment)
    const [cw, ch] = [bw * cover.size * w, bh * cover.size * h]
    const [left, top] = [x * w - cw / 2, y * h - ch / 2]
    ctx.save()
    ctx.beginPath()
    if (cover.shape === 'ellipse') ctx.ellipse(x * w, y * h, cw / 2, ch / 2, 0, 0, Math.PI * 2)
    else ctx.rect(left, top, cw, ch)
    ctx.clip()
    // The object is reduced to a few cells and stretched back, so nothing can be recovered from the result.
    const cells = Math.round(24 - 20 * cover.strength)
    const cell = Math.max(cw, ch) / cells
    const nx = Math.max(1, Math.ceil(cw / cell))
    const ny = Math.max(1, Math.ceil(ch / cell))
    // One more cell on every side gives the blur something to mix with at the edge.
    const small = tiny.getContext('2d')!
    small.clearRect(0, 0, nx + 4, ny + 4)
    small.imageSmoothingQuality = 'high'
    const toX = source.width / w
    const toY = source.height / h
    small.drawImage(source.image, (left - cell + w / 2) * toX, (top - cell + h / 2) * toY, (nx + 2) * cell * toX, (ny + 2) * cell * toY, 0, 0, nx + 2, ny + 2)
    ctx.imageSmoothingEnabled = cover.kind === 'blur'
    if (cover.kind === 'blur') ctx.filter = `blur(${(cell * 0.6 * (fix?.scale ?? 1)).toFixed(1)}px)`
    ctx.drawImage(tiny, 0, 0, nx + 2, ny + 2, left - cell, top - cell, (nx + 2) * cell, (ny + 2) * cell)
    ctx.restore()
  }
  return { image: plate, width: w, height: h }
}

function drawClip(ctx: Ctx, clip: Clip, { project, W, H, t, source: sourceFor, tools }: Scene) {
  const at = placeAt(project, clip, t, tools)
  const alpha = clamp(at.opacity, 0, 1) * fadeLevel(clip, clamp(t, clip.start, clipEnd(clip)))
  if (alpha <= 0) return
  ctx.save()
  if (clip.type === 'text') drawText(ctx, clip, at, W, H, t - clip.start, alpha)
  else {
    const original = sourceFor(clip)
    if (original && original.width) {
      const box = mediaBox(clip, at, W, H, original.width, original.height)
      const source = prepare(original, clip, box, t)
      ctx.globalAlpha = alpha
      ctx.translate(box.cx, box.cy)
      ctx.rotate((box.rotation * Math.PI) / 180)
      if (clip.flipX) ctx.scale(-1, 1)
      if (clip.crop) {
        const { left, top } = clip.crop
        const part = cropped(clip)
        ctx.beginPath()
        ctx.rect((left - 0.5) * box.width, (top - 0.5) * box.height, part.width * box.width, part.height * box.height)
        ctx.clip()
      }
      if (hasLook(clip)) {
        const done = applyEffects(source, box.width, box.height, clip, t - clip.start)
        ctx.drawImage(done.canvas, 0, 0, done.width, done.height, -box.width / 2, -box.height / 2, box.width, box.height)
      } else ctx.drawImage(source.image, -box.width / 2, -box.height / 2, box.width, box.height)
    }
  }
  ctx.restore()
}

interface PlacedWord {
  text: string
  index: number
  x: number
  y: number
  width: number
}

interface Layout {
  words: PlacedWord[]
  size: number
  line: number
  width: number
  height: number
}

/** Breaks the text into lines. Coordinates are relative to the centre of the block, before scaling. */
export function layoutText(ctx: Ctx, clip: TextClip, W: number, H: number): Layout {
  const s = clip.style
  const size = s.size * Math.min(W, H)
  ctx.font = `${s.italic ? 'italic ' : ''}${s.weight} ${size}px "${s.font}", sans-serif`
  ctx.letterSpacing = `${s.letterSpacing * size}px`
  const cased = (text: string) => (s.uppercase ? text.toLocaleUpperCase() : text)
  const paragraphs = clip.words?.length ? [clip.words.map(w => w.text)] : clip.text.split('\n').map(p => p.split(/\s+/).filter(Boolean))
  const space = ctx.measureText(' ').width
  const limit = s.maxWidth * W
  const lines: { words: PlacedWord[]; width: number }[] = []
  let index = 0
  for (const paragraph of paragraphs) {
    let row: { words: PlacedWord[]; width: number } = { words: [], width: 0 }
    for (const raw of paragraph) {
      const text = cased(raw)
      const width = ctx.measureText(text).width
      if (row.words.length && row.width + space + width > limit) {
        lines.push(row)
        row = { words: [], width: 0 }
      }
      const x = row.words.length ? row.width + space : 0
      row.words.push({ text, index: index++, x, y: 0, width })
      row.width = x + width
    }
    lines.push(row)
  }
  const line = size * s.lineHeight
  const width = Math.max(1, ...lines.map(l => l.width))
  const height = line * lines.length
  lines.forEach((l, i) => {
    const shift = s.align === 'left' ? -width / 2 : s.align === 'right' ? width / 2 - l.width : -l.width / 2
    for (const word of l.words) {
      word.x += shift
      word.y = -height / 2 + line * (i + 0.5)
    }
  })
  return { words: lines.flatMap(l => l.words), size, line, width, height }
}

const PAD = 0.38

export function textBox(ctx: Ctx, clip: TextClip, at: Transform, W: number, H: number): Box {
  ctx.save()
  const { width, height, size } = layoutText(ctx, clip, W, H)
  ctx.restore()
  const k = at.scale
  return {
    cx: W / 2 + at.x * W, cy: H / 2 + at.y * H,
    width: (width + size * PAD * 2) * k, height: (height + size * PAD) * k, rotation: at.rotation,
  }
}

function drawText(ctx: Ctx, clip: TextClip, at: Transform, W: number, H: number, local: number, alpha: number) {
  const s = clip.style
  const { words, size, line, width, height } = layoutText(ctx, clip, W, H)
  if (!words.length) return
  const intro = clamp(local / 0.28, 0, 1)
  const ease = 1 - (1 - intro) ** 3
  let scale = at.scale
  let lift = 0
  if (s.animation === 'fade') alpha *= intro
  if (s.animation === 'rise') {
    alpha *= intro
    lift = (1 - ease) * size * 0.6
  }
  if (s.animation === 'pop') scale *= 0.78 + 0.22 * (ease + Math.sin(intro * Math.PI) * 0.35)

  ctx.globalAlpha = alpha
  ctx.translate(W / 2 + at.x * W, H / 2 + at.y * H + lift)
  ctx.rotate((at.rotation * Math.PI) / 180)
  ctx.scale(scale, scale)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'

  if (s.boxOpacity > 0) {
    ctx.globalAlpha = alpha * s.boxOpacity
    ctx.fillStyle = s.boxColor
    const px = size * PAD
    const py = (size * PAD) / 2
    ctx.beginPath()
    ctx.roundRect(-width / 2 - px, -height / 2 - py, width + px * 2, height + py * 2, size * 0.2)
    ctx.fill()
    ctx.globalAlpha = alpha
  }

  const timed = clip.words ?? []
  const active = timed.findLastIndex(w => w.start <= local + 1e-3)
  const total = words.reduce((n, w) => n + w.text.length, 0)
  let letters = s.animation === 'type' ? Math.floor((local / Math.min(clip.duration * 0.6, total * 0.045)) * total) : Infinity

  const shown: { word: PlacedWord; text: string; active: boolean }[] = []
  for (const word of words) {
    if (letters <= 0) break
    if (s.activeWord === 'reveal' && timed.length && word.index > active) break
    shown.push({ word, text: letters >= word.text.length ? word.text : word.text.slice(0, letters), active: timed.length > 0 && word.index === active })
    letters -= word.text.length
  }

  if (s.activeWord === 'box') {
    const item = shown.find(i => i.active)
    if (item) {
      ctx.fillStyle = s.activeColor
      const px = size * 0.16
      ctx.beginPath()
      ctx.roundRect(item.word.x - px, item.word.y - line * 0.5, item.word.width + px * 2, line, size * 0.16)
      ctx.fill()
    }
  }

  // The canvas scale does not affect shadows, so the scale goes into the numbers.
  const shadow = () => {
    ctx.shadowColor = `rgba(0,0,0,${s.shadow})`
    ctx.shadowBlur = size * scale * 0.22
    ctx.shadowOffsetY = size * scale * 0.045
  }
  if (s.strokeWidth > 0) {
    if (s.shadow > 0) shadow()
    ctx.strokeStyle = s.strokeColor
    ctx.lineWidth = size * s.strokeWidth * 2
    for (const { word, text } of shown) ctx.strokeText(text, word.x, word.y)
    ctx.shadowColor = 'transparent'
  } else if (s.shadow > 0) shadow()
  for (const { word, text, active: on } of shown) {
    ctx.fillStyle = on && (s.activeWord === 'color' || s.activeWord === 'light') ? s.activeColor : s.color
    if (s.activeWord !== 'light' || !timed.length) {
      ctx.fillText(text, word.x, word.y)
      continue
    }
    ctx.save()
    if (word.index > active) ctx.globalAlpha = alpha * 0.38
    else if (on) {
      // The word that sounds jumps up a little and settles.
      const jump = 1 - clamp((local - timed[active].start) / 0.18, 0, 1)
      const [cx, cy] = [word.x + word.width / 2, word.y]
      ctx.translate(cx, cy - size * 0.07 * jump)
      ctx.scale(1 + 0.07 * jump, 1 + 0.07 * jump)
      ctx.translate(-cx, -cy)
    }
    ctx.fillText(text, word.x, word.y)
    ctx.restore()
  }
}
