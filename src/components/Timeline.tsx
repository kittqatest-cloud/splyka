import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent, type ReactNode, type RefObject, useSyncExternalStore } from 'react'
import { clamp, clipEnd, findClip, freeStart, keyTimes, previousClip, projectDuration, snap, snapToFrame, sourceTime, transitionInto, trimClip, valueAt } from '../../shared/timeline.ts'
import type { Clip, Media, Project, Track } from '../../shared/types.ts'
import { mediaUrl } from '../api.ts'
import { player } from '../engine/player.ts'
import { duckAt, heardVersion, loadPeaks } from '../sound.ts'
import {
  addMedia, addTrack, dragKeys, duplicateSelected, edit, mediaById, moveClips, placeTrack, redo, removeMarker, removeSelected, removeTrack, splitAtPlayhead,
  toggleMarker, toggleTrack, trackKindFor, undo, updateClip, useStore,
} from '../store.ts'
import { ClipMenu } from './ClipMenu.tsx'
import { clock } from './fields.tsx'
import { AddMore } from './AddFiles.tsx'
import { Icon, IconButton } from './Icon.tsx'
import { onPhone } from '../device.ts'
import { tr } from '../lang.ts'

export const MEDIA_DRAG = 'application/x-skleyka-media'
const LANE = 58
const TEXT_LANE = 34
const PEAKS = 50
const SNAP_PX = 8
const laneHeight = (t: Track) => (t.kind === 'text' ? TEXT_LANE : LANE)

interface Drag {
  ids: string[]
  delta: number
  /** Track under the pointer; null makes a new one. */
  trackId: string | null
  start: number
  duration: number
}

const snapPoints = (p: Project, ignore: string[]) => [
  0, player.time, ...(p.markers ?? []), ...p.tracks.flatMap(t => t.clips.filter(c => !ignore.includes(c.id)).flatMap(c => [c.start, clipEnd(c)])),
]

export function Timeline({ children }: { children?: ReactNode }) {
  const project = useStore(s => s.project)!
  const selection = useStore(s => s.selection)
  const zoom = useStore(s => s.zoom)
  const snapping = useStore(s => s.snapping)
  const canUndo = useStore(s => s.past.length > 0)
  const canRedo = useStore(s => s.future.length > 0)
  const scroller = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ left: 0, width: 1000 })
  const [drag, setDrag] = useState<Drag | null>(null)
  const [snapLine, setSnapLine] = useState<number | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const [dropLane, setDropLane] = useState<string | null>(null)
  const [lifted, setLifted] = useState<{ id: string; to: number } | null>(null)
  /** Drags a track by its name to another place. */
  const onHead = (e: PointerEvent<HTMLDivElement>, track: Track) => {
    if (track.kind === 'audio' || e.button !== 0 || (e.target as Element).closest('button')) return
    const heads = [...e.currentTarget.parentElement!.querySelectorAll<HTMLElement>('.head[data-picture]')]
    const from = e.clientY
    let to = -1
    const move = (ev: globalThis.PointerEvent) => {
      if (to < 0 && Math.abs(ev.clientY - from) < 5) return
      to = heads.findIndex(h => ev.clientY < h.getBoundingClientRect().bottom)
      if (to < 0) to = heads.length - 1
      setLifted({ id: track.id, to })
    }
    const stop = (ev: globalThis.PointerEvent) => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', stop)
      removeEventListener('pointercancel', stop)
      setLifted(null)
      if (to >= 0 && ev.type === 'pointerup') placeTrack(track.id, to)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', stop)
    addEventListener('pointercancel', stop)
  }
  const total = projectDuration(project)
  /** New files go to the end of the lowest video track. */
  const main = project.tracks.findLast(t => t.kind === 'video' && !t.locked)
  const width = Math.max(view.width, (total + 12) * zoom)

  useEffect(() => {
    const el = scroller.current!
    const update = () => setView({ left: el.scrollLeft, width: el.clientWidth })
    update()
    el.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [])

  // The playhead moves outside React, at the frame rate of the player.
  useEffect(() => {
    let shown = player.time
    const place = () => {
      const x = player.time * zoom
      if (playhead.current) playhead.current.style.transform = `translateX(${x}px)`
      const el = scroller.current!
      // Only when the time changes: a timeline the user has scrolled away stays where it is.
      if (player.time !== shown && (x > el.scrollLeft + el.clientWidth - (player.playing ? 40 : 0) || x < el.scrollLeft)) el.scrollLeft = x - 80
      shown = player.time
    }
    place()
    return player.subscribe(place)
  }, [zoom])

  const zoomTo = useCallback((next: number, anchor?: number) => {
    const el = scroller.current!
    const old = useStore.getState().zoom
    const value = Math.min(600, Math.max(1.5, next))
    const x = anchor ?? Math.min(el.clientWidth, Math.max(0, player.time * old - el.scrollLeft))
    const t = (el.scrollLeft + x) / old
    useStore.setState({ zoom: value })
    requestAnimationFrame(() => (el.scrollLeft = t * value - x))
  }, [])
  const fit = () => {
    const el = scroller.current!
    useStore.setState({ zoom: Math.min(600, Math.max(1.5, (el.clientWidth - 60) / Math.max(1, total))) })
    el.scrollLeft = 0
  }
  // Two fingers change the scale.
  useEffect(() => {
    const el = scroller.current!
    let from: { distance: number; zoom: number } | null = null
    const distance = (e: TouchEvent) => Math.abs(e.touches[0].clientX - e.touches[1].clientX) + 1
    const onTouch = (e: TouchEvent) => {
      if (e.touches.length !== 2) return void (from = null)
      e.preventDefault()
      if (e.type === 'touchstart' || !from) return void (from = { distance: distance(e), zoom: useStore.getState().zoom })
      zoomTo((from.zoom * distance(e)) / from.distance, (e.touches[0].clientX + e.touches[1].clientX) / 2 - el.getBoundingClientRect().left)
    }
    const kinds = ['touchstart', 'touchmove', 'touchend'] as const
    for (const kind of kinds) el.addEventListener(kind, onTouch, { passive: false })
    return () => kinds.forEach(kind => el.removeEventListener(kind, onTouch))
  }, [zoomTo])
  useEffect(() => {
    const el = scroller.current!
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      zoomTo(useStore.getState().zoom * Math.exp(-e.deltaY * 0.002), e.clientX - el.getBoundingClientRect().left)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomTo])

  const timeAt = (clientX: number) => {
    const el = scroller.current!
    return Math.max(0, (clientX - el.getBoundingClientRect().left + el.scrollLeft) / zoom)
  }
  const laneAt = (clientY: number, kind: Track['kind']) => {
    for (const el of scroller.current!.querySelectorAll<HTMLElement>('[data-track]')) {
      const r = el.getBoundingClientRect()
      if (clientY >= r.top && clientY < r.bottom) return project.tracks.find(t => t.id === el.dataset.track && t.kind === kind && !t.locked)?.id ?? null
    }
    return null
  }

  const follow = (move: (e: globalThis.PointerEvent) => void, end: (cancelled: boolean) => void) => {
    const stop = (cancelled: boolean) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      setSnapLine(null)
      end(cancelled)
    }
    const onUp = () => stop(false)
    const onCancel = () => stop(true)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      stop(true)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
  }

  const scrub = (e: PointerEvent) => {
    if (e.button !== 0) return
    if (player.playing) player.pause()
    const go = (x: number) => player.seek(snapToFrame(timeAt(x), project.fps))
    go(e.clientX)
    follow(ev => go(ev.clientX), () => {})
  }

  /** A finger that stays in place is a tap. A finger that moves scrolls the timeline, and the browser then cancels the pointer. */
  const onTap = (e: PointerEvent, run: () => void) => {
    const { clientX, clientY } = e
    let moved = false
    follow(ev => (moved ||= Math.hypot(ev.clientX - clientX, ev.clientY - clientY) > 8), cancelled => cancelled || moved || run())
  }

  const onClip = (e: PointerEvent, clip: Clip, track: Track) => {
    if (e.button !== 0) return
    e.stopPropagation()
    // The first tap selects a clip. Only a selected one can be dragged.
    if (e.pointerType === 'touch' && !selection.includes(clip.id)) return onTap(e, () => useStore.setState({ selection: [clip.id] }))
    let ids = selection.includes(clip.id) ? selection : [clip.id]
    if (e.ctrlKey || e.shiftKey) ids = selection.includes(clip.id) ? selection.filter(id => id !== clip.id) : [...selection, clip.id]
    useStore.setState({ selection: ids })
    if (!ids.includes(clip.id)) return
    const originX = e.clientX
    const originY = e.clientY
    const points = snapPoints(project, ids)
    let current: Drag | null = null
    follow(ev => {
      const dx = ev.clientX - originX
      if (!current && Math.hypot(dx, ev.clientY - originY) < 4) return
      let delta = Math.max(-clip.start, dx / zoom)
      if (snapping) {
        const tolerance = SNAP_PX / zoom
        const a = snap(clip.start + delta, points, tolerance)
        const b = snap(clipEnd(clip) + delta, points, tolerance)
        const useStart = a !== null && (b === null || Math.abs(a - clip.start - delta) <= Math.abs(b - clipEnd(clip) - delta))
        if (useStart) delta = a - clip.start
        else if (b !== null) delta = b - clipEnd(clip)
        setSnapLine(useStart ? a : b)
      }
      const trackId = ids.length > 1 ? track.id : laneAt(ev.clientY, track.kind)
      const target = project.tracks.find(t => t.id === trackId)
      const start = ids.length > 1 ? clip.start + delta : target ? freeStart(target, clip.start + delta, clip.duration, ids) : clip.start + delta
      current = { ids, delta, trackId, start, duration: clip.duration }
      setDrag(current)
    }, cancelled => {
      setDrag(null)
      if (current && !cancelled) moveClips(ids, current.delta, ids.length > 1 ? undefined : current.trackId)
      else if (!current && !e.ctrlKey && !e.shiftKey) useStore.setState({ selection: [clip.id] })
    })
  }

  const onTrim = (e: PointerEvent, clip: Clip, edge: 'start' | 'end') => {
    if (e.button !== 0) return
    e.stopPropagation()
    useStore.setState({ selection: [clip.id] })
    const grab = timeAt(e.clientX) - (edge === 'start' ? clip.start : clipEnd(clip))
    const points = snapPoints(project, [clip.id])
    const source = clip.type === 'media' ? mediaById(clip.mediaId)?.duration ?? Infinity : Infinity
    let changed = false
    follow(ev => {
      let t = snapToFrame(timeAt(ev.clientX) - grab, project.fps)
      const s = snapping ? snap(t, points, SNAP_PX / zoom) : null
      if (s !== null) t = s
      setSnapLine(s)
      changed = true
      edit(p => updateClip(p, clip.id, (_c, track) => trimClip(track, clip, edge, t, source)), `trim:${clip.id}`)
    }, cancelled => {
      if (cancelled && changed) undo()
    })
  }

  /** A click on a key goes to it, a drag moves all keys of that moment. */
  const onKeyMark = (e: PointerEvent, clip: Clip, t: number) => {
    if (e.button !== 0) return
    e.stopPropagation()
    useStore.setState({ selection: [clip.id] })
    if (player.playing) player.pause()
    const originX = e.clientX
    let at = t
    follow(ev => {
      if (at === t && Math.abs(ev.clientX - originX) < 4) return
      at = clamp(snapToFrame(clip.start + t + (ev.clientX - originX) / zoom, project.fps) - clip.start, 0, clip.duration)
      dragKeys(clip.id, t, at)
    }, cancelled => {
      if (cancelled && at !== t) undo()
      else player.seek(clip.start + at)
    })
  }

  const onDrop = (e: DragEvent) => {
    const media = mediaById(e.dataTransfer.getData(MEDIA_DRAG))
    setDropLane(null)
    if (!media) return
    e.preventDefault()
    e.stopPropagation()
    addMedia(media, { trackId: laneAt(e.clientY, trackKindFor(media.kind)), start: timeAt(e.clientX) })
  }
  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(MEDIA_DRAG)) return
    e.preventDefault()
    const lane = (e.target as HTMLElement).closest<HTMLElement>('[data-track]')
    setDropLane(lane?.dataset.track ?? null)
  }

  const moving = drag && findClip(project, drag.ids[0])
  return (
    <section className="timeline" aria-label={tr('Таймлайн')}>
      {children}
      <div className="toolbar">
        <div>
          <IconButton icon="undo" label={tr('Отменить (Ctrl+Z)')} onClick={undo} disabled={!canUndo} />
          <IconButton icon="redo" label={tr('Повторить (Ctrl+Shift+Z)')} onClick={redo} disabled={!canRedo} />
          <i className="divider" />
          <IconButton icon="split" label={tr('Разрезать под курсором (S)')} onClick={splitAtPlayhead} disabled={!total} guide="trim" />
          <IconButton icon="flag" label={tr('Метка под курсором (M)')} onClick={toggleMarker} disabled={!total} />
          <IconButton icon="copy" label={tr('Дублировать (Ctrl+D)')} onClick={duplicateSelected} disabled={!selection.length} />
          <IconButton icon="trash" label={tr('Удалить (Delete)')} onClick={() => removeSelected(false)} disabled={!selection.length} />
          <IconButton icon="ripple" label={tr('Удалить и сдвинуть остальное (Shift+Delete)')} onClick={() => removeSelected(true)} disabled={!selection.length} />
        </div>
        <button type="button" className="settings-button" onClick={() => useStore.setState(s => ({ sheet: s.sheet === 'settings' ? null : 'settings' }))}><Icon name="settings" size={17} />{selection.length ? tr('Настроить') : tr('Ролик')}</button>
        <div>
          <IconButton icon="magnet" label={tr('Прилипание к краям клипов')} pressed={snapping} onClick={() => useStore.setState({ snapping: !snapping })} />
          <input type="range" aria-label={tr('Масштаб таймлайна')} min={Math.log(1.5)} max={Math.log(600)} step={0.01} value={Math.log(zoom)} onChange={e => zoomTo(Math.exp(Number(e.target.value)))} />
          <button type="button" className="quiet" onClick={fit}>{tr('Весь ролик')}</button>
        </div>
      </div>

      <div className="tracks">
        <div className="heads">
          <div className="ruler-corner">
            <button type="button" className="quiet" onClick={() => addTrack('video')}><Icon name="plus" size={13} />{tr('Видео')}</button>
            <button type="button" className="quiet" onClick={() => addTrack('audio')}><Icon name="plus" size={13} />{tr('Звук')}</button>
          </div>
          {project.tracks.map(track => (
            <div key={track.id} className="head" style={{ height: laneHeight(track) }} data-picture={track.kind !== 'audio' || undefined} data-lifted={lifted?.id === track.id || undefined} data-drop={lifted && lifted.id !== track.id && project.tracks[lifted.to]?.id === track.id ? (project.tracks.findIndex(t => t.id === lifted.id) < lifted.to ? 'below' : 'above') : undefined}
              onPointerDown={e => onHead(e, track)}>
              <Icon name={track.captions ? 'captions' : track.kind === 'text' ? 'text' : track.kind === 'audio' ? 'music' : 'media'} size={15} />
              {track.kind === 'audio' ? <span title={tr(track.name)}>{tr(track.name)}</span> : (
                <span role="button" tabIndex={0} title={tr('Перетащите, чтобы дорожка была выше или ниже: верхняя закрывает нижние')} aria-label={tr('{0}, порядок меняют стрелки вверх и вниз', tr(track.name))} onKeyDown={e => {
                  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                  e.preventDefault()
                  e.stopPropagation()
                  placeTrack(track.id, project.tracks.indexOf(track) + (e.key === 'ArrowUp' ? -1 : 1))
                }}>{tr(track.name)}</span>
              )}
              {track.kind !== 'text' && <IconButton size={15} icon={track.muted ? 'mute' : 'sound'} label={track.muted ? tr('Включить звук дорожки') : tr('Выключить звук дорожки')} onClick={() => toggleTrack(track.id, 'muted')} />}
              {track.kind !== 'audio' && <IconButton size={15} icon={track.hidden ? 'eyeOff' : 'eye'} label={track.hidden ? tr('Показать дорожку') : tr('Скрыть дорожку')} onClick={() => toggleTrack(track.id, 'hidden')} />}
              {track.clips.length > 0 && <IconButton size={15} icon={track.locked ? 'lock' : 'unlock'} pressed={!!track.locked} label={track.locked ? tr('Снять защиту с дорожки') : tr('Защитить дорожку от изменений')} onClick={() => toggleTrack(track.id, 'locked')} />}
              {track.clips.length === 0 && <IconButton size={15} icon="close" label={tr('Убрать пустую дорожку')} onClick={() => removeTrack(track.id)} />}
            </div>
          ))}
        </div>

        <div className="scroller" ref={scroller} onDragOver={onDragOver} onDragLeave={() => setDropLane(null)} onDrop={onDrop}>
          <div className="content" style={{ width }}>
            <Ruler view={view} zoom={zoom} onPointerDown={scrub} />
            {project.markers?.map(m => <button type="button" key={m} className="marker" style={{ left: m * zoom }} title={tr('Метка {0}. Двойной щелчок уберёт её', clock(m))} aria-label={tr('Метка {0}', clock(m))} onPointerDown={e => e.stopPropagation()} onClick={() => player.seek(m)} onDoubleClick={() => removeMarker(m)} />)}
            {project.tracks.map(track => (
              <div key={track.id} data-track={track.id} className={`lane ${track.kind}`} data-off={track.hidden || track.muted || undefined} data-locked={track.locked || undefined}
                data-target={dropLane === track.id || (drag && drag.trackId === track.id) || undefined} style={{ height: laneHeight(track) }}
                onPointerDown={e => {
                  const x = e.clientX
                  if (e.pointerType === 'touch') return onTap(e, () => {
                    useStore.setState({ selection: [] })
                    player.seek(snapToFrame(timeAt(x), project.fps))
                  })
                  useStore.setState({ selection: [] })
                  scrub(e)
                }}>
                {track.clips.map(clip => (
                  clipEnd(clip) * zoom < view.left - 200 || clip.start * zoom > view.left + view.width + 200 ? null : (
                    <ClipView key={clip.id} clip={clip} track={track} zoom={zoom} view={view} selected={selection.includes(clip.id)}
                      ghost={!!drag?.ids.includes(clip.id)} onPointerDown={e => onClip(e, clip, track)} onTrim={(e, edge) => onTrim(e, clip, edge)} onKeyMark={(e, t) => onKeyMark(e, clip, t)} onMenu={(x, y) => {
                        if (!selection.includes(clip.id)) useStore.setState({ selection: [clip.id] })
                        setMenu({ x, y })
                      }} />
                  )
                ))}
                {!drag && !track.locked && track.kind !== 'text' && track.clips.map(clip => {
                  const previous = previousClip(track, clip)
                  if (!previous || Math.min(previous.duration, clip.duration) * zoom < 26) return null
                  const half = (transitionInto(track, clip)?.half ?? 0) * zoom
                  return (
                    <div key={clip.id} className="joint" style={{ left: clip.start * zoom }}>
                      {half > 0 && <i style={{ width: half * 2 }} />}
                      <button type="button" aria-label={tr('Переход между клипами')} title={tr('Переход между клипами')} data-on={half > 0 || undefined} onPointerDown={e => e.stopPropagation()}
                        onClick={() => useStore.setState({ selection: [clip.id], tab: 'join' })}><Icon name="join" size={12} /></button>
                    </div>
                  )
                })}
                {!drag && !track.locked && track.clips.length > 0 && track.id === main?.id && <AddMore left={Math.max(...track.clips.map(clipEnd)) * zoom + 8} />}
                {drag && moving && drag.ids.length === 1 && drag.trackId === track.id && <div className="landing" style={{ left: drag.start * zoom, width: drag.duration * zoom }} />}
                {drag && drag.ids.length > 1 && track.clips.filter(c => drag.ids.includes(c.id)).map(c => <div key={c.id} className="landing" style={{ left: (c.start + drag.delta) * zoom, width: c.duration * zoom }} />)}
              </div>
            ))}
            {drag && drag.trackId === null && <div className="new-lane">{tr('Отпустите, чтобы создать новую дорожку')}</div>}
            {total === 0 && <p className="empty-timeline">{onPhone ? tr('Здесь появятся ваши клипы') : tr('Перетащите сюда видео из медиатеки или дважды щёлкните по файлу.')}</p>}
            {snapLine !== null && <i className="snap-line" style={{ left: snapLine * zoom }} />}
            <div className="playhead" ref={playhead} />
          </div>
        </div>
      </div>
      {menu && <ClipMenu {...menu} onClose={closeMenu} />}
    </section>
  )
}

function Ruler({ view, zoom, onPointerDown }: { view: { left: number; width: number }; zoom: number; onPointerDown: (e: PointerEvent) => void }) {
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(s => s * zoom >= 70) ?? 1200
  const first = Math.floor(view.left / zoom / step)
  const count = Math.ceil(view.width / zoom / step) + 2
  return (
    <div className="ruler" onPointerDown={onPointerDown}>
      {Array.from({ length: count }, (_, i) => {
        const t = (first + i) * step
        return <span key={first + i} style={{ left: t * zoom }}>{step < 1 ? `${clock(t)}.${Math.round((t % 1) * 10) % 10}` : clock(t)}</span>
      })}
    </div>
  )
}

interface ClipProps {
  clip: Clip
  track: Track
  zoom: number
  view: { left: number; width: number }
  selected: boolean
  ghost: boolean
  onPointerDown: (e: PointerEvent) => void
  onTrim: (e: PointerEvent, edge: 'start' | 'end') => void
  onKeyMark: (e: PointerEvent, t: number) => void
  onMenu: (x: number, y: number) => void
}

function ClipView({ clip, track, zoom, view, selected, ghost, onPointerDown, onTrim, onKeyMark, onMenu }: ClipProps) {
  const media = useStore(s => (clip.type === 'media' ? s.media.find(m => m.id === clip.mediaId) : undefined))
  const left = clip.start * zoom
  const width = Math.max(3, clip.duration * zoom)
  const label = clip.type === 'text' ? clip.text : media?.name ?? tr('Файл не найден')
  const kind = track.captions ? 'captions' : track.kind
  return (
    <div className={`clip ${kind}`} data-clip={clip.id} data-selected={selected || undefined} data-ghost={ghost || undefined} data-missing={(clip.type === 'media' && !media) || undefined}
      style={{ left, width } as CSSProperties} title={label} onPointerDown={onPointerDown} onContextMenu={e => {
        e.preventDefault()
        onMenu(e.clientX, e.clientY)
      }}>
      {media && clip.type === 'media' && <ClipPicture clip={clip} media={media} zoom={zoom} height={laneHeight(track) - 6} from={Math.max(0, view.left - left - 50)} to={Math.min(width, view.left + view.width - left + 50)} />}
      <span className="clip-name">{clip.type === 'media' && (clip.curve ? <b>{tr('кривая')}</b> : clip.speed !== 1 && <b>{Number(clip.speed.toFixed(2))}x</b>)}{label}</span>
      {width > 18 && (['start', 'end'] as const).map(edge => <i key={edge} className={`edge ${edge}`} onPointerDown={e => onTrim(e, edge)} />)}
      {clip.keys && keyTimes(clip).map(t => <i key={t} className="mark" title={tr('Ключ: щёлкните, чтобы перейти, или перетащите')} style={{ left: t * zoom }} onPointerDown={e => onKeyMark(e, t)} />)}
    </div>
  )
}

const thumbs = new Map<string, Promise<HTMLImageElement>>()
function cached<T>(map: Map<string, Promise<T>>, id: string, load: () => Promise<T>) {
  let item = map.get(id)
  if (!item) map.set(id, (item = load()))
  return item
}

/** Frames and the sound wave. Only the visible part of a clip is drawn. */
function ClipPicture({ clip, media, zoom, height, from, to }: { clip: Extract<Clip, { type: 'media' }>; media: Media; zoom: number; height: number; from: number; to: number }) {
  const ref: RefObject<HTMLCanvasElement | null> = useRef(null)
  const [strip, setStrip] = useState<HTMLImageElement | null>(null)
  const [wave, setWave] = useState<Uint8Array | null>(null)
  const width = Math.max(0, Math.round(to - from))
  const sound = clip.kind === 'audio'
  // The wave of music that gives way to a voice is drawn as it will sound.
  const project = useStore(s => (clip.duck === undefined ? null : s.project))
  const heard = useSyncExternalStore(heardVersion.subscribe, heardVersion.get)

  useEffect(() => {
    let alive = true
    if (!sound)
      cached(thumbs, media.id, async () => {
        const img = new Image()
        img.src = mediaUrl(media.id, media.kind === 'image' ? 'file' : 'thumbs')
        await img.decode()
        return img
      }).then(img => alive && setStrip(img), () => {})
    if (media.hasAudio)
      void loadPeaks(media.id).then(p => alive && setWave(p))
    return () => void (alive = false)
  }, [media.id, media.hasAudio, media.kind, sound])

  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas || !width) return
    const dpr = devicePixelRatio
    canvas.width = width * dpr
    canvas.height = height * dpr
    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)
    const waveHeight = sound ? height : wave ? 16 : 0
    const stripHeight = height - waveHeight
    if (strip && !sound) {
      const count = media.kind === 'image' ? 1 : media.thumbCount ?? 1
      const sw = strip.naturalWidth / count
      const tile = Math.max(8, (stripHeight * sw) / strip.naturalHeight)
      for (let i = Math.floor(from / tile); i * tile < to; i++) {
        const source = sourceTime(clip, clip.start + ((i + 0.5) * tile) / zoom)
        const n = media.kind === 'image' ? 0 : Math.min(count - 1, Math.max(0, Math.floor(source / (media.thumbStep ?? 1))))
        ctx.drawImage(strip, n * sw, 0, sw, strip.naturalHeight, i * tile - from, 0, tile + 0.5, stripHeight)
      }
    }
    if (wave) {
      ctx.fillStyle = sound ? 'rgba(200,235,210,.72)' : 'rgba(205,225,240,.75)'
      const middle = stripHeight + waveHeight / 2
      for (let x = 0; x < width; x += 2) {
        const a = Math.floor(sourceTime(clip, clip.start + (from + x) / zoom) * PEAKS)
        const b = Math.max(a + 1, Math.floor(sourceTime(clip, clip.start + (from + x + 2) / zoom) * PEAKS))
        let max = 0
        for (let i = a; i < b; i += Math.max(1, (b - a) >> 4)) max = Math.max(max, wave[i] ?? 0)
        const h = Math.max(1, Math.min(1, (max / 255) * valueAt(clip, 'volume', (from + x) / zoom) * (project ? duckAt(project, clip, clip.start + (from + x) / zoom) : 1)) * (waveHeight - 3))
        ctx.fillRect(x, middle - h / 2, 1.4, h)
      }
    }
  }, [strip, wave, width, height, from, to, zoom, clip, media, project, project && heard])

  return width ? <canvas ref={ref} style={{ left: from, width, height }} /> : null
}
