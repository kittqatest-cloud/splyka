import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Icon } from './Icon.tsx'
import { tr } from '../lang.ts'

// What the user has opened and closed stays that way for every clip.
const FOLDS = 'splyka-folds'
let folds: Record<string, boolean> = {}
try {
  folds = JSON.parse(localStorage.getItem(FOLDS) ?? '{}')
} catch { /* a broken record only loses the open sections */ }

/** A group of settings. `folded` starts closed; `active` marks a feature that is switched on. */
export function Section({ title, children, folded, active }: { title: string; children: ReactNode; folded?: boolean; active?: boolean }) {
  const [open, setOpen] = useState(folds[title] ?? !folded)
  const toggle = () => {
    folds = { ...folds, [title]: !open }
    localStorage.setItem(FOLDS, JSON.stringify(folds))
    setOpen(!open)
  }
  return (
    <section className="section" data-open={open || undefined}>
      <h3>
        <button type="button" aria-expanded={open} onClick={toggle}>
          <Icon name="chevron" size={13} />
          <span>{title}</span>
          {active && <i title={tr('Включено')} />}
        </button>
      </h3>
      {open && <div className="section-body">{children}</div>}
    </section>
  )
}

interface NumberProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  /** Shown value = stored value * factor. */
  factor?: number
  onChange: (v: number) => void
  children?: ReactNode
}

const clampShare = (v: number) => Math.min(100, Math.max(0, v * 100))

/** Slider with an exact value next to it. */
export function Slider({ label, value, min, max, step = 1, unit = '', factor = 1, onChange, children }: NumberProps) {
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2
  const shown = (value * factor).toFixed(digits)
  const [draft, setDraft] = useState(shown)
  useEffect(() => setDraft(shown), [shown])
  const commit = () => {
    const v = Number(draft.replace(',', '.'))
    if (draft.trim() && Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)) / factor)
    else setDraft(shown)
  }
  return (
    <div className="slider" data-wide={!!children || undefined}>
      <label>
        <span>{label}</span>
        <input type="range" min={min} max={max} step={step} value={value * factor} onChange={e => onChange(Number(e.target.value) / factor)}
          style={{ '--zero': `${clampShare((0 - min) / (max - min))}%`, '--at': `${clampShare((value * factor - min) / (max - min))}%` } as CSSProperties} />
      </label>
      <span className="number">
        <input aria-label={tr('{0}, точное значение', label)} inputMode="decimal" value={draft} onChange={e => setDraft(e.target.value)} onBlur={commit}
          onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()} />
        {unit && <i>{unit}</i>}
      </span>
      {children}
    </div>
  )
}

export function Select<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className="row">
      <span>{label}</span>
      <select value={String(value)} onChange={e => onChange(options.find(o => String(o[0]) === e.target.value)![0])}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  )
}

export function Segmented<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="row" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="segmented">
        {options.map(([v, text]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
      </div>
    </div>
  )
}

export function Color({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="row">
      <span>{label}</span>
      <input type="color" value={value} onChange={e => onChange(e.target.value)} />
    </label>
  )
}

export function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="row check">
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={value} onChange={e => onChange(e.target.checked)} />
    </label>
  )
}

export function timecode(t: number, fps = 30) {
  const frames = Math.round(t * fps)
  const s = Math.floor(frames / fps)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}:${pad(Math.round(frames % fps))}`
}

export const megabytes = (bytes: number) => (bytes >= 1e9 ? tr('{0} ГБ', (bytes / 1e9).toFixed(1)) : tr('{0} МБ', Math.max(0.1, bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)))

export const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
