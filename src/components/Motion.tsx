// Controls that depend on the playhead: keys and the speed curve.
import { useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react'
import { clamp, dropKey, hasKey, KEY_GAP, keyTimes, putKey, sourceEnd, sourceTime, speedAt, valueAt } from '../../shared/timeline.ts'
import type { Animated, Clip, Ease, MediaClip, SpeedPoint } from '../../shared/types.ts'
import { player } from '../engine/player.ts'
import { SPEED_CURVES } from '../presets.ts'
import { changeClip, clipTime, easeKeys, setPace } from '../store.ts'
import { Select, Slider } from './fields.tsx'
import { IconButton } from './Icon.tsx'
import { tr } from '../lang.ts'

// During playback a few updates a second are enough for the numbers.
const moment = () => (player.playing ? Math.floor(player.time * 6) / 6 : player.time)
export function useClipTime(clip: Clip) {
  useSyncExternalStore(player.subscribe, moment)
  return clipTime(clip)
}
const covers = (clip: Clip) => player.time >= clip.start - 1e-3 && player.time <= clip.start + clip.duration + 1e-3

function toggleKeys(clip: Clip, props: Animated[], local: number) {
  const all = props.every(p => hasKey(clip, p, local))
  changeClip(clip.id, c => props.reduce((next, p) => (all ? dropKey(next, p, local) : hasKey(next, p, local) ? next : putKey(next, p, valueAt(next, p, local), local)), c))
}

interface AnimatedProps {
  clip: Clip
  prop: Animated
  label: string
  unit?: string
  factor?: number
  min: number
  max: number
  /** Captions move together and have no keys. */
  plain?: boolean
  onChange: (v: number) => void
}

/** Slider with a key button. With keys, a change writes a key at the playhead. */
export function AnimatedSlider({ clip, prop, plain, ...slider }: AnimatedProps) {
  const local = useClipTime(clip)
  const on = hasKey(clip, prop, local)
  return (
    <Slider {...slider} value={valueAt(clip, prop, local)}>
      {!plain && (
        <button type="button" className="key" data-used={!!clip.keys?.[prop] || undefined} aria-pressed={on} disabled={!covers(clip)}
          title={on ? tr('Убрать ключ') : tr('Поставить ключ')} aria-label={`${slider.label}: ${on ? tr('убрать ключ') : tr('поставить ключ')}`} onClick={() => toggleKeys(clip, [prop], local)} />
      )}
    </Slider>
  )
}

/** Steps between keys, a key for several properties at once, and the kind of motion. */
export function KeyBar({ clip, props, hint }: { clip: Clip; props: Animated[]; hint: string }) {
  const local = useClipTime(clip)
  const times = keyTimes(clip)
  const back = times.findLast(t => t < local - KEY_GAP)
  const next = times.find(t => t > local + KEY_GAP)
  const here = Object.values(clip.keys ?? {}).flat().find(k => Math.abs(k.t - local) < KEY_GAP)
  const all = props.every(p => hasKey(clip, p, local))
  return (
    <>
      <div className="row">
        <span>{tr('Ключевые кадры')}</span>
        <div className="key-bar">
          <IconButton icon="back" size={15} label={tr('К предыдущему ключу')} disabled={back === undefined} onClick={() => player.seek(clip.start + back!)} />
          <button type="button" className="key" data-used={times.length > 0 || undefined} aria-pressed={all} disabled={!covers(clip)} title={all ? tr('Убрать ключи') : tr('Поставить ключ')} aria-label={all ? tr('Убрать ключи') : tr('Поставить ключ')}
            onClick={() => toggleKeys(clip, props, local)} />
          <IconButton icon="next" size={15} label={tr('К следующему ключу')} disabled={next === undefined} onClick={() => player.seek(clip.start + next!)} />
        </div>
      </div>
      {!times.length && <p className="hint">{hint}</p>}
      {here && next !== undefined && <Select<Ease> label={tr('До следующего ключа')} value={here.ease} onChange={ease => easeKeys(clip.id, local, ease)} options={[['smooth', tr('Плавно')], ['linear', tr('Ровно')], ['hold', tr('Скачком')]]} />}
    </>
  )
}

const WIDTH = 258
const HEIGHT = 112
const MIN = 0.1
const MAX = 8
const toY = (v: number) => 6 + (1 - Math.log(v / MIN) / Math.log(MAX / MIN)) * (HEIGHT - 12)
const toSpeed = (y: number) => clamp(MIN * (MAX / MIN) ** (1 - (y - 6) / (HEIGHT - 12)), MIN, MAX)

export function SpeedCurve({ clip }: { clip: MediaClip }) {
  useClipTime(clip)
  const svg = useRef<SVGSVGElement>(null)
  // While a point is dragged the clip changes its length, but the scale under the pointer must not move.
  const [held, setHeld] = useState<[number, number] | null>(null)
  const [chosen, setChosen] = useState<number | null>(null)
  const [from, to] = held ?? [clip.offset, sourceEnd(clip)]
  const points = clip.curve!
  const toX = (s: number) => ((s - from) / (to - from)) * WIDTH
  const inside = (p: SpeedPoint) => p.s >= from - 1e-6 && p.s <= to + 1e-6

  const replace = (list: SpeedPoint[]) => setPace(clip.id, list)
  const move = (i: number, s: number, v: number) => {
    const min = i ? points[i - 1].s + 0.05 : -Infinity
    const max = i < points.length - 1 ? points[i + 1].s - 0.05 : Infinity
    // Speeds near 1x stick to it, that is the one people look for.
    replace(points.map((p, n) => (n === i ? { s: clamp(clamp(s, from, to), min, max), v: Math.abs(v - 1) < 0.06 ? 1 : Number(v.toFixed(2)) } : p)))
  }
  const place = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect()
    return { s: from + clamp((e.clientX - r.left) / r.width, 0, 1) * (to - from), v: toSpeed(((e.clientY - r.top) / r.height) * HEIGHT) }
  }
  const drag = (e: PointerEvent, i: number) => {
    e.stopPropagation()
    setChosen(i)
    setHeld([from, to])
    const onMove = (ev: globalThis.PointerEvent) => {
      const at = place(ev)
      move(i, at.s, at.v)
    }
    const stop = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      setHeld(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }
  const remove = (i: number) => {
    if (points.length <= 2) return
    setChosen(null)
    replace(points.filter((_, n) => n !== i))
  }
  const onKey = (e: KeyboardEvent, i: number) => {
    const p = points[i]
    const step = (to - from) / 50
    const act: Record<string, () => void> = {
      ArrowLeft: () => move(i, p.s - step, p.v), ArrowRight: () => move(i, p.s + step, p.v),
      ArrowUp: () => move(i, p.s, clamp(p.v + 0.1, MIN, MAX)), ArrowDown: () => move(i, p.s, clamp(p.v - 0.1, MIN, MAX)),
      Delete: () => remove(i), Backspace: () => remove(i),
    }
    if (!act[e.key]) return
    e.preventDefault()
    e.stopPropagation()
    act[e.key]()
  }

  const line = Array.from({ length: 87 }, (_, i) => `${i ? 'L' : 'M'}${i * 3} ${toY(speedAt(clip, from + ((i * 3) / WIDTH) * (to - from))).toFixed(1)}`).join('')
  const now = sourceTime(clip, clamp(player.time, clip.start, clip.start + clip.duration))
  const point = chosen !== null ? points[chosen] : undefined
  return (
    <>
      <div className="chips">
        {SPEED_CURVES.map(c => <button type="button" key={c.name} onClick={() => {
          setChosen(null)
          replace(c.points.map(([share, v]) => ({ s: from + share * (to - from), v })))
        }}>{c.name}</button>)}
      </div>
      <svg ref={svg} className="curve" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="group" aria-label={tr('Кривая скорости')} onDoubleClick={e => {
        const at = place(e)
        if (points.some(p => Math.abs(p.s - at.s) < 0.05)) return
        replace([...points, { s: at.s, v: speedAt(clip, at.s) }].sort((a, b) => a.s - b.s))
      }}>
        {[0.5, 1, 2, 4].map(v => <g key={v}><path className="grid" data-one={v === 1 || undefined} d={`M0 ${toY(v)}H${WIDTH}`} /><text x="13" y={toY(v) - 2}>{v}x</text></g>)}
        <path className="line" d={line} />
        <path className="now" d={`M${toX(now)} 0V${HEIGHT}`} />
        {points.map((p, i) => inside(p) && (
          <circle key={i} cx={clamp(toX(p.s), 5, WIDTH - 5)} cy={toY(p.v)} r="5" tabIndex={0} role="slider" aria-label={tr('Точка {0}', i + 1)} aria-valuenow={p.v} aria-valuemin={MIN} aria-valuemax={MAX} aria-valuetext={`${p.v}x`}
            data-chosen={chosen === i || undefined} onFocus={() => setChosen(i)} onPointerDown={e => drag(e, i)} onDoubleClick={e => e.stopPropagation()} onKeyDown={e => onKey(e, i)} />
        ))}
      </svg>
      {point && inside(point) ? (
        <>
          <Slider label={tr('Скорость в точке')} unit="x" min={MIN} max={MAX} step={0.05} value={point.v} onChange={v => move(chosen!, point.s, v)} />
          <button type="button" className="quiet" disabled={points.length <= 2} onClick={() => remove(chosen!)}>{tr('Удалить точку')}</button>
        </>
      ) : <p className="hint">{tr('Двигайте точки. Двойной щелчок по графику добавляет новую.')}</p>}
    </>
  )
}
