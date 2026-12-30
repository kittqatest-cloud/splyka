import { useEffect, useSyncExternalStore } from 'react'
import { canFit } from '../../shared/fit.ts'
import { nextStep, STEPS, type Step } from '../../shared/guide.ts'
import { onPhone } from '../device.ts'
import { autoMake } from '../auto.ts'
import { edit, report, useStore, type Panel } from '../store.ts'
import { IconButton } from './Icon.tsx'
import { tr } from '../lang.ts'

const KEY = 'splyka-guide'
/** After so many finished videos the hints turn themselves off. */
const ENOUGH = 3
interface Kept { off: boolean; made: number; skipped: Record<string, Step[]> }
let kept: Kept = { off: false, made: 0, skipped: {} }
try {
  kept = { ...kept, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
} catch {}
const watchers = new Set<() => void>()
const change = (next: Partial<Kept>) => {
  kept = { ...kept, ...next }
  localStorage.setItem(KEY, JSON.stringify(kept))
  watchers.forEach(fn => fn())
}
const useKept = () => useSyncExternalStore(fn => (watchers.add(fn), () => void watchers.delete(fn)), () => kept)

export const useGuideOn = () => !useKept().off
export const setGuide = (on: boolean) => change({ off: !on, made: 0, ...(on ? { skipped: {} } : {}) })
const skip = (project: string, step: Step) => change({ skipped: Object.fromEntries([...Object.entries(kept.skipped).filter(([id]) => id !== project).slice(-30), [project, [...(kept.skipped[project] ?? []), step]]]) })
/** A finished video ends the hints for this project. */
export function videoMade(project: string) {
  skip(project, 'export')
  change({ made: kept.made + 1, off: kept.off || kept.made + 1 >= ENOUGH })
}

const TEXTS: Record<Step, string> = {
  add: tr('Добавьте видео или фото'),
  trim: onPhone ? tr('Отрежьте лишнее') : tr('Отрежьте лишнее: потяните край клипа или разрежьте его'),
  text: tr('Добавьте титр или субтитры'),
  music: tr('Добавьте музыку'),
  export: tr('Если всё готово, сохраните ролик'),
}
/** Steps that open a panel. The others show their button right on the screen. */
const OPENS: Partial<Record<Step, [Panel, string]>> = { text: ['text', tr('Титр')], music: ['media', tr('Музыка')] }

/** One line above the timeline that says what to do next. The button it means is lit up through data-guide, see the styles. */
export function Guide({ onExport }: { onExport: () => void }) {
  const project = useStore(s => s.project)!
  const media = useStore(s => s.media)
  const uploading = useStore(s => s.uploads.length > 0)
  const { off, skipped } = useKept()
  const made = project.auto && !project.auto.done && project.tracks.some(t => t.clips.length) ? project.auto : null
  const step = off || uploading || made ? null : nextStep(project, media, skipped[project.id])
  useEffect(() => {
    if (step) document.documentElement.dataset.next = step
    return () => void delete document.documentElement.dataset.next
  }, [step])
  if (made) return (
    <div className="guide-bar made" role="status">
      <span>{tr('Ролик готов. Посмотрите, что получилось')}</span>
      <button type="button" className="go" onClick={onExport}>{tr('Сохранить')}</button>
      <button type="button" onClick={() => autoMake({ ...made, seed: made.seed + 1 }, true).catch(report)}>{tr('Другой вариант')}</button>
      <button type="button" className="quiet" onClick={() => edit(p => ({ ...p, auto: { ...made, done: true } }))}>{tr('Поправить')}</button>
    </div>
  )
  if (!step) return null
  const opens = OPENS[step]
  return (
    <div className="guide-bar" role="status">
      <small>{STEPS.indexOf(step) + 1}/{STEPS.length}</small>
      <span>{TEXTS[step]}</span>
      {opens && <button type="button" className="go" onClick={() => useStore.setState({ panel: opens[0], sheet: 'panel' })}>{opens[1]}</button>}
      {step === 'trim' && canFit(project, 15) && <button type="button" className="go" onClick={() => useStore.setState({ selection: [], sheet: 'settings' })}>{tr('Укоротить')}</button>}
      {step !== 'add' && <button type="button" className="quiet" onClick={() => skip(project.id, step)}>{tr('Пропустить')}</button>}
      {!onPhone && <IconButton icon="close" size={14} label={tr('Выключить подсказки')} onClick={() => setGuide(false)} />}
    </div>
  )
}
