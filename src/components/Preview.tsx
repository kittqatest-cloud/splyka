import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react'
import { clamp, frameSize, sourceTime, transformAt } from '../../shared/timeline.ts'
import type { Clip, MediaClip, Project, TextClip } from '../../shared/types.ts'
import { clock, exactClock } from '../../shared/clock.ts'
import { applyFix } from '../../shared/motion.ts'
import { growth, hostOf, mediaBox, objectAt, objectOnFrame, offsetUnits, placeAt, seenBox, toPicture, type Box } from '../../shared/place.ts'
import { textBox, visibleClips, type Ctx } from '../engine/compositor.ts'
import { player } from '../engine/player.ts'
import { fixFor } from '../engine/steady.ts'
import { loadFonts } from '../fonts.ts'
import { cutObject, importFiles, pickFiles, report, setClicks, setTransform, trackObject, useStore } from '../store.ts'
import { GALLERY, onPhone } from '../device.ts'
import { Icon, IconButton } from './Icon.tsx'
import { lang, tr } from '../lang.ts'

const measure = document.createElement('canvas').getContext('2d') as Ctx

/** The first step of a new video: one press adds files right to the timeline. */
function EmptyFrame() {
  const uploads = useStore(s => s.uploads)
  const preparing = useStore(s => s.media.some(m => m.status === 'processing'))
  const input = useRef<HTMLInputElement>(null)
  const [picking, setPicking] = useState(false)
  const pick = async () => {
    if (onPhone) return input.current!.click()
    setPicking(true)
    await pickFiles(true).catch(error => (/Windows/.test(String(error)) ? input.current!.click() : report(error)))
    setPicking(false)
  }
  const sent = uploads.reduce((n, u) => n + u.progress, 0) / (uploads.length || 1)
  if (uploads.length || preparing) return (
    <div className="empty-frame" role="status">
      <b>{uploads.length && sent < 1 ? tr('Копирую… {0}%', Math.floor(sent * 100)) : tr('Готовлю файл…')}</b>
      <progress value={uploads.length && sent < 1 ? sent : undefined} />
      {onPhone && <span>{tr('Не закрывайте страницу')}</span>}
    </div>
  )
  return (
    <>
      <button type="button" className="empty-frame" data-guide="add" disabled={picking} onPointerDown={e => e.stopPropagation()} onClick={pick}>
        <Icon name="plus" size={34} />
        <b>{tr('Добавить видео')}</b>
        <span>{onPhone ? tr('Нажмите и выберите в галерее видео или фото') : tr('Нажмите или перетащите файлы в окно')}</span>
      </button>
      <input ref={input} type="file" hidden multiple accept={onPhone ? GALLERY : 'video/*,audio/*,image/*'} onChange={e => {
        void importFiles([...(e.target.files ?? [])], true)
        e.target.value = ''
      }} />
    </>
  )
}

const tools = { fix: fixFor }
const moment = (clip: Clip) => clamp(player.time, clip.start, clip.start + clip.duration)
/** Values set by the user, before the tracked object moves the clip. */
const valuesOf = (clip: Clip) => transformAt(clip, moment(clip) - clip.start)

/** Place of the whole picture of a clip. A crop leaves only a part of it, see outlineOf. */
function boxOf(project: Project, clip: Clip, W: number, H: number): Box | null {
  const at = placeAt(project, clip, moment(clip), tools)
  if (clip.type === 'text') return textBox(measure, clip, at, W, H)
  const source = player.sourceFor(clip)
  return source && mediaBox(clip, at, W, H, source.width, source.height)
}

function outlineOf(project: Project, clip: Clip, W: number, H: number) {
  const box = boxOf(project, clip, W, H)
  return box && clip.type === 'media' ? seenBox(clip, box) : box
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
  const box = selected && !playing ? outlineOf(project, selected, view.width, view.height) : null
  const picking = useStore(s => s.picking)
  const target = picking && selected?.id === picking && selected.type === 'media' ? selected : null
  const cutting = useStore(s => s.cutting)
  const cut = cutting && selected?.id === cutting.clipId && selected.type === 'media' ? selected : null
  const [taking, setTaking] = useState(false)
  const [frame, setFrame] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const object = selected?.type === 'media' && !playing && !target && !cut ? objectBox(project, selected, view.width, view.height) : null
  // Another clip or playback ends the choice.
  useEffect(() => {
    if (picking && (playing || selection[0] !== picking)) useStore.setState({ picking: null })
    if (cutting && (playing || selection[0] !== cutting.clipId)) useStore.setState({ cutting: null })
  }, [picking, cutting, playing, selection])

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

  /** A click adds a place to the object or takes one away. */
  const onClick = (e: PointerEvent, clip: MediaClip) => {
    const rect = canvas.current!.getBoundingClientRect()
    const picture = boxOf(project, clip, view.width, view.height)
    if (!picture) return
    const [x, y] = toPicture(project, clip, moment(clip), (e.clientX - rect.left) / view.width - 0.5, (e.clientY - rect.top) / view.height - 0.5, picture.width / picture.height, tools)
    if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) return
    void setClicks([...cutting!.clicks, { x: x + 0.5, y: y + 0.5, add: !(taking || e.altKey || e.button === 2) }])
  }

  const onStage = (e: PointerEvent) => {
    if (cut) return onClick(e, cut)
    if (target) return onPick(e, target)
    if (playing) return player.pause()
    const rect = canvas.current!.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const locked = new Set(project.tracks.filter(t => t.locked).flatMap(t => t.clips.map(c => c.id)))
    const inside = visible.filter(c => {
      if (locked.has(c.id)) return false
      const b = outlineOf(project, c, view.width, view.height)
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
    <section className="preview" aria-label={tr('Просмотр')}>
      <div className="stage" data-picking={!!target || !!cut || undefined} ref={stage} onPointerDown={onStage} onContextMenu={e => cut && e.preventDefault()}>
        <div className="frame" style={view}>
          <canvas ref={canvas} width={width} height={height} />
          {empty && (
            <EmptyFrame />
          )}
          {guides.x && <i className="guide vertical" />}
          {guides.y && <i className="guide horizontal" />}
          {frame && <i className="pick" style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }} />}
          {target && !frame && <p className="pick-hint">{tr('Обведите объект рамкой. Esc отменит.')}</p>}
          {object && <i className="object" style={{ width: object.width, height: object.height, transform: `translate(${object.cx - object.width / 2}px, ${object.cy - object.height / 2}px) rotate(${object.rotation}deg)` }} />}
          {cut && <Found clip={cut} box={boxOf(project, cut, view.width, view.height)} mask={cutting!.mask} clicks={cutting!.clicks} width={view.width} height={view.height} />}
          {cut && (
            <div className="cut-bar" onPointerDown={e => e.stopPropagation()}>
              {cutting!.clicks.length === 0 ? <span>{tr('Щёлкните по предмету')}</span> : (
                <>
                  <button type="button" aria-pressed={!taking} onClick={() => setTaking(false)}>{tr('Добавить')}</button>
                  <button type="button" aria-pressed={taking} onClick={() => setTaking(true)}>{tr('Убрать')}</button>
                  <button type="button" onClick={() => void setClicks(cutting!.clicks.slice(0, -1))}>{tr('Назад')}</button>
                  <button type="button" className="primary" disabled={cutting!.busy || !cutting!.mask} onClick={() => void cutObject()}>{cutting!.busy ? tr('Ищу…') : tr('Вырезать')}</button>
                </>
              )}
              <button type="button" onClick={() => useStore.setState({ cutting: null })}>{tr('Отмена')}</button>
            </div>
          )}
          {box && !target && !cut && (
            <div className="selection" style={{ width: box.width, height: box.height, transform: `translate(${box.cx - box.width / 2}px, ${box.cy - box.height / 2}px) rotate(${box.rotation}deg)` }}>
              {['nw', 'ne', 'sw', 'se'].map(corner => <span key={corner} className={`handle ${corner}`} onPointerDown={onScale} />)}
              <span className="handle rotate" onPointerDown={onRotate} />
            </div>
          )}
        </div>
      </div>
      <div className="transport">
        <span className="time"><b>{exactClock(time, lang === 'ru' ? ',' : '.')}</b> / <Total /></span>
        <div>
          <IconButton icon="start" label={tr('В начало (Home)')} onClick={() => player.seek(0)} />
          <button type="button" className="play" aria-label={playing ? tr('Пауза (пробел)') : tr('Смотреть (пробел)')} title={playing ? tr('Пауза (пробел)') : tr('Смотреть (пробел)')} onClick={player.toggle}>
            <Icon name={playing ? 'pause' : 'play'} size={20} />
          </button>
        </div>
        <span className="format">{project.aspect}, {project.fps} {tr('к/с')}<IconButton icon="full" size={17} label={tr('На весь экран (F)')} onClick={toggleFull} /></span>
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
  return <>{clock(Math.round(end))}</>
}

/** What the network has taken for the object, painted over the picture, and the places of the clicks. */
function Found({ clip, box, mask, clicks, width, height }: { clip: MediaClip; box: Box | null; mask: string | null; clicks: { x: number; y: number; add: boolean }[]; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (!box) return
    const k = devicePixelRatio
    ctx.scale(k, k)
    ctx.translate(box.cx, box.cy)
    ctx.rotate((box.rotation * Math.PI) / 180)
    if (clip.flipX) ctx.scale(-1, 1)
    const fix = fixFor(clip, sourceTime(clip, moment(clip)))
    if (fix) {
      ctx.translate(fix.x * box.width, fix.y * box.width)
      ctx.rotate(fix.angle)
      ctx.scale(fix.scale, fix.scale)
    }
    if (mask) {
      const bytes = Uint8Array.from(atob(mask), c => c.charCodeAt(0))
      const small = document.createElement('canvas')
      small.width = small.height = 256
      const picture = new ImageData(256, 256)
      for (let i = 0; i < bytes.length; i++) picture.data.set([245, 184, 61, Math.min(150, Math.max(0, (bytes[i] - 118) * 8))], i * 4)
      small.getContext('2d')!.putImageData(picture, 0, 0)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(small, -box.width / 2, -box.height / 2, box.width, box.height)
    }
    for (const c of clicks) {
      ctx.beginPath()
      ctx.arc((c.x - 0.5) * box.width, (c.y - 0.5) * box.height, 6, 0, Math.PI * 2)
      ctx.fillStyle = c.add ? '#35c46a' : '#ff4b4b'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#ffffff'
      ctx.stroke()
    }
  })
  return <canvas ref={ref} className="found" width={width * devicePixelRatio} height={height * devicePixelRatio} />
}
