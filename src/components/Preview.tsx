import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react'
import { clamp, frameSize, sourceTime, transformAt } from '../../shared/timeline.ts'
import type { Clip, MediaClip, Project, TextClip } from '../../shared/types.ts'
import { applyFix } from '../../shared/motion.ts'
import { growth, hostOf, mediaBox, objectAt, objectOnFrame, offsetUnits, placeAt, toPicture, type Box } from '../../shared/place.ts'
import { textBox, visibleClips, type Ctx } from '../engine/compositor.ts'
import { player } from '../engine/player.ts'
import { fixFor } from '../engine/steady.ts'
import { loadFonts } from '../fonts.ts'
import { setTransform, trackObject, useStore } from '../store.ts'
import { timecode } from './fields.tsx'
import { Icon, IconButton } from './Icon.tsx'

const measure = document.createElement('canvas').getContext('2d') as Ctx

const tools = { fix: fixFor }
const moment = (clip: Clip) => clamp(player.time, clip.start, clip.start + clip.duration)
/** Values set by the user, before the tracked object moves the clip. */
const valuesOf = (clip: Clip) => transformAt(clip, moment(clip) - clip.start)

function boxOf(project: Project, clip: Clip, W: number, H: number): Box | null {
  const at = placeAt(project, clip, moment(clip), tools)
  if (clip.type === 'text') return textBox(measure, clip, at, W, H)
  const source = player.sourceFor(clip)
  return source && mediaBox(clip, at, W, H, source.width, source.height)
}

/** Outline of the tracked object on the frame. */
function objectBox(project: Project, clip: MediaClip, W: number, H: number): Box | null {
  const track = clip.tracking
  const box = track && boxOf(project, clip, W, H)
  if (!box) return null
  const s = sourceTime(clip, moment(clip))
  const fix = fixFor(clip, s)
  let [x, y, w, h] = objectAt(track, s)
  if (fix) {
    ;[x, y] = applyFix(fix, x, y, track.aspect)
    w *= fix.scale
    h *= fix.scale
  }
  const a = (box.rotation * Math.PI) / 180
  const [u, v] = [x * box.width * (clip.flipX ? -1 : 1), y * box.height]
  return { cx: box.cx + u * Math.cos(a) - v * Math.sin(a), cy: box.cy + u * Math.sin(a) + v * Math.cos(a), width: w * box.width, height: h * box.height, rotation: box.rotation }
}

/** How far the clip goes on the frame when its own x or y changes by one, in shares of the frame. */
function reach(project: Project, clip: Clip): [number, number] {
  const host = clip.follow && hostOf(project, clip.follow.id, moment(clip))
  if (!host) return [1, 1]
  const k = growth(clip, objectOnFrame(project, host, moment(clip), tools).width)
  return offsetUnits(project).map(v => v * k) as [number, number]
}

function hit(box: Box, x: number, y: number) {
  const a = (-box.rotation * Math.PI) / 180
  const dx = x - box.cx
  const dy = y - box.cy
  return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= box.width / 2 && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= box.height / 2
}

export function Preview() {
  const project = useStore(s => s.project)!
  const selection = useStore(s => s.selection)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [view, setView] = useState({ width: 0, height: 0 })
  const [guides, setGuides] = useState({ x: false, y: false })
  const playing = useSyncExternalStore(player.subscribe, player.getPlaying)
  const time = useSyncExternalStore(player.subscribe, player.getTime)
  useSyncExternalStore(player.subscribe, player.getLoads)
  const full = useMemo(() => frameSize(project.aspect, 1080), [project.aspect])

  useEffect(() => {
    const el = stage.current!
    const fit = () => {
      const k = Math.min((el.clientWidth - 32) / full.width, (el.clientHeight - 24) / full.height)
      setView({ width: Math.max(1, Math.floor(full.width * k)), height: Math.max(1, Math.floor(full.height * k)) })
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    return () => observer.disconnect()
  }, [full])

  useEffect(() => {
    player.attach(canvas.current)
    return () => player.attach(null)
  }, [])
  const k = Math.min(1, (view.width * devicePixelRatio) / full.width)
  const width = Math.max(2, Math.round(full.width * k))
  const height = Math.max(2, Math.round(full.height * k))
  useEffect(() => player.draw(), [width, height])

  const faces = useMemo(() => {
    const styles = project.tracks.flatMap(t => t.clips.filter((c): c is TextClip => c.type === 'text').map(c => c.style))
    return JSON.stringify([...new Set(styles.map(s => `${s.weight}|${s.font}`))])
  }, [project.tracks])
  useEffect(() => {
    const styles = (JSON.parse(faces) as string[]).map(f => ({ weight: Number(f.split('|')[0]), font: f.split('|')[1] }))
    void loadFonts(styles).then(() => player.draw())
  }, [faces])

  const visible = visibleClips(project, time)
  const selected = visible.find(c => c.id === selection[0])
  const box = selected && !playing ? boxOf(project, selected, view.width, view.height) : null
  const picking = useStore(s => s.picking)
  const target = picking && selected?.id === picking && selected.type === 'media' ? selected : null
  const [frame, setFrame] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const object = selected?.type === 'media' && !playing && !target ? objectBox(project, selected, view.width, view.height) : null
  // Another clip or playback ends the choice.
  useEffect(() => {
    if (picking && (playing || selection[0] !== picking)) useStore.setState({ picking: null })
  }, [picking, playing, selection])

  const drag = (e: PointerEvent, move: (dx: number, dy: number, e: globalThis.PointerEvent) => void, end?: () => void) => {
    e.preventDefault()
    const { clientX, clientY } = e
    let moved = false
    const onMove = (ev: globalThis.PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - clientX, ev.clientY - clientY) < 3) return
      moved = true
      move(ev.clientX - clientX, ev.clientY - clientY, ev)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setGuides({ x: false, y: false })
      end?.()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const onPick = (e: PointerEvent, clip: MediaClip) => {
    const rect = canvas.current!.getBoundingClientRect()
    const x0 = clamp(e.clientX - rect.left, 0, view.width)
    const y0 = clamp(e.clientY - rect.top, 0, view.height)
    let area = { x: x0, y: y0, width: 0, height: 0 }
    drag(e, (dx, dy) => {
      const x1 = clamp(x0 + dx, 0, view.width)
      const y1 = clamp(y0 + dy, 0, view.height)
      area = { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) }
      setFrame(area)
    }, () => {
      setFrame(null)
      const picture = boxOf(project, clip, view.width, view.height)
      if (!picture || area.width < 8 || area.height < 8) return
      const s = sourceTime(clip, moment(clip))
      const k = fixFor(clip, s)?.scale ?? 1
      const [x, y] = toPicture(project, clip, moment(clip), (area.x + area.width / 2) / view.width - 0.5, (area.y + area.height / 2) / view.height - 0.5, picture.width / picture.height, tools)
      if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) return
      void trackObject(clip, [x, y, area.width / picture.width / k, area.height / picture.height / k], s)
    })
  }

  const onStage = (e: PointerEvent) => {
    if (target) return onPick(e, target)
    if (playing) return player.pause()
    const rect = canvas.current!.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const inside = visible.filter(c => {
      const b = boxOf(project, c, view.width, view.height)
      return b && hit(b, x, y)
    })
    const chosen = inside.find(c => c.id === selected?.id) ?? inside.at(-1)
    useStore.setState({ selection: chosen ? [chosen.id] : [] })
    if (!chosen) return
    const from = valuesOf(chosen)
    const [rx, ry] = reach(project, chosen)
    const free = !chosen.follow && !(chosen.type === 'media' && chosen.centred)
    drag(e, (dx, dy) => {
      let nx = from.x + dx / view.width / rx
      let ny = from.y + dy / view.height / ry
      const cx = free && Math.abs(nx) * view.width < 7
      const cy = free && Math.abs(ny) * view.height < 7
      if (cx) nx = 0
      if (cy) ny = 0
      setGuides({ x: cx, y: cy })
      setTransform(chosen.id, { x: nx, y: ny })
    })
  }

  const onScale = (e: PointerEvent) => {
    if (!selected || !box) return
    e.stopPropagation()
    const rect = canvas.current!.getBoundingClientRect()
    const distance = (x: number, y: number) => Math.hypot(x - rect.left - box.cx, y - rect.top - box.cy)
    const from = distance(e.clientX, e.clientY)
    const scale = valuesOf(selected).scale
    drag(e, (_dx, _dy, ev) => setTransform(selected.id, { scale: Math.max(0.05, Math.min(10, (scale * distance(ev.clientX, ev.clientY)) / from)) }))
  }

  const onRotate = (e: PointerEvent) => {
    if (!selected || !box) return
    e.stopPropagation()
    const rect = canvas.current!.getBoundingClientRect()
    drag(e, (_dx, _dy, ev) => {
      let angle = (Math.atan2(ev.clientY - rect.top - box.cy, ev.clientX - rect.left - box.cx) * 180) / Math.PI + 90
      if (angle > 180) angle -= 360
      const near = Math.round(angle / 45) * 45
      setTransform(selected.id, { rotation: Math.abs(angle - near) < 3 ? near : Math.round(angle) })
    })
  }

  const empty = project.tracks.every(t => !t.clips.length)
  return (
    <section className="preview" aria-label="Просмотр">
      <div className="stage" data-picking={!!target || undefined} ref={stage} onPointerDown={onStage}>
        <div className="frame" style={view}>
          <canvas ref={canvas} width={width} height={height} />
          {empty && (
            <div className="empty-frame">
              <Icon name="media" size={34} />
              <b>Здесь появится ролик</b>
              <span>Добавьте видео слева или перетащите файлы в окно</span>
            </div>
          )}
          {guides.x && <i className="guide vertical" />}
          {guides.y && <i className="guide horizontal" />}
          {frame && <i className="pick" style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }} />}
          {target && !frame && <p className="pick-hint">Обведите объект рамкой. Esc отменит.</p>}
          {object && <i className="object" style={{ width: object.width, height: object.height, transform: `translate(${object.cx - object.width / 2}px, ${object.cy - object.height / 2}px) rotate(${object.rotation}deg)` }} />}
          {box && !target && (
            <div className="selection" style={{ width: box.width, height: box.height, transform: `translate(${box.cx - box.width / 2}px, ${box.cy - box.height / 2}px) rotate(${box.rotation}deg)` }}>
              {['nw', 'ne', 'sw', 'se'].map(corner => <span key={corner} className={`handle ${corner}`} onPointerDown={onScale} />)}
              <span className="handle rotate" onPointerDown={onRotate} />
            </div>
          )}
        </div>
      </div>
      <div className="transport">
        <span className="time"><b>{timecode(time, project.fps)}</b> / <Total /></span>
        <div>
          <IconButton icon="start" label="В начало (Home)" onClick={() => player.seek(0)} />
          <button type="button" className="play" aria-label={playing ? 'Пауза (пробел)' : 'Смотреть (пробел)'} title={playing ? 'Пауза (пробел)' : 'Смотреть (пробел)'} onClick={player.toggle}>
            <Icon name={playing ? 'pause' : 'play'} size={20} />
          </button>
        </div>
        <span className="format">{project.aspect}, {project.fps} к/с<IconButton icon="full" size={17} label="На весь экран (F)" onClick={toggleFull} /></span>
      </div>
    </section>
  )
}

/** Only the picture and the play buttons fill the screen. */
export function toggleFull() {
  if (document.fullscreenElement) void document.exitFullscreen()
  else void document.querySelector('.preview')?.requestFullscreen().catch(() => {})
}

function Total() {
  const project = useStore(s => s.project)!
  const end = Math.max(0, ...project.tracks.flatMap(t => t.clips.map(c => c.start + c.duration)))
  return <>{timecode(end, project.fps)}</>
}
