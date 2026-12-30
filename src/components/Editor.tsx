import { useEffect, useState } from 'react'
import { projectDuration } from '../../shared/timeline.ts'
import { player } from '../engine/player.ts'
import { copySelected, cutSelected, duplicateSelected, duration, importFiles, notify, paste, pasteLook, redo, removeSelected, setProject, splitAtPlayhead, toggleMarker, undo, useStore } from '../store.ts'
import { ExportDialog } from './ExportDialog.tsx'
import { Logo } from './Home.tsx'
import { Guide } from './Guide.tsx'
import { Icon, IconButton } from './Icon.tsx'
import { Inspector } from './Inspector.tsx'
import { Preview, toggleFull } from './Preview.tsx'
import { Shortcuts } from './Shortcuts.tsx'
import { SidePanel } from './SidePanel.tsx'
import { Timeline } from './Timeline.tsx'
import { tr } from '../lang.ts'

const HEIGHT = 'splyka-timeline'

/** Keys are matched by position, so they work in the Russian layout too. */
function onKey(e: KeyboardEvent, help: () => void) {
  const el = e.target as HTMLElement
  if (el.closest('dialog') || el.matches('input:not([type=range]):not([type=checkbox]), textarea, select')) return
  if (e.key === '?' || (e.shiftKey && e.code === 'Slash')) return help()
  const fps = useStore.getState().project?.fps ?? 30
  const step = (frames: number) => player.seek(Math.round(player.time * fps + frames) / fps)
  const ctrl = e.ctrlKey || e.metaKey
  const actions: Record<string, (() => void) | undefined> = ctrl
    ? { KeyZ: e.shiftKey ? redo : undo, KeyY: redo, KeyD: duplicateSelected, KeyB: splitAtPlayhead,
        // Selected text on the page is copied by the browser.
        KeyC: getSelection()?.toString() ? undefined : copySelected, KeyX: cutSelected, KeyV: e.shiftKey ? pasteLook : paste,
        KeyA: () => useStore.setState(s => ({ selection: s.project!.tracks.flatMap(t => (t.locked ? [] : t.clips.map(c => c.id))) })) }
    : { Space: player.toggle, KeyS: splitAtPlayhead, KeyF: toggleFull, KeyM: toggleMarker, Delete: () => removeSelected(e.shiftKey), Backspace: () => removeSelected(e.shiftKey),
        ArrowLeft: () => step(e.shiftKey ? -fps : -1), ArrowRight: () => step(e.shiftKey ? fps : 1), Home: () => player.seek(0), End: () => player.seek(duration()),
        // The first press ends the choice of an object, the next one the selection.
        Escape: () => useStore.setState(s => (s.cutting ? { cutting: null } : s.picking ? { picking: null } : { selection: [] })) }
  const action = actions[e.code]
  if (!action || (el.matches('input[type=range]') && e.code.startsWith('Arrow'))) return
  e.preventDefault()
  action()
}

export function Editor({ onHome }: { onHome: () => void }) {
  const project = useStore(s => s.project)!
  const saved = useStore(s => s.saved)
  const [exporting, setExporting] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [help, setHelp] = useState(false)
  const [height, setHeight] = useState(() => Number(localStorage.getItem(HEIGHT)) || 0)

  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey(e, () => setHelp(true))
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [])

  const limit = (v: number) => Math.round(Math.min(innerHeight - 300, Math.max(190, v)))
  const resize = (v: number) => {
    setHeight(limit(v))
    localStorage.setItem(HEIGHT, String(limit(v)))
  }
  const onResize = (e: React.PointerEvent<HTMLElement>) => {
    const bar = e.currentTarget
    bar.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => resize(innerHeight - ev.clientY)
    bar.addEventListener('pointermove', move)
    bar.addEventListener('lostpointercapture', () => bar.removeEventListener('pointermove', move), { once: true })
  }

  const files = (e: React.DragEvent) => e.dataTransfer.types.includes('Files')
  return (
    <div className="editor" style={height ? { gridTemplateRows: `48px minmax(0, 1fr) min(${height}px, calc(100vh - 300px))` } : undefined} onDragOver={e => {
      if (!files(e)) return
      e.preventDefault()
      setDropping(true)
    }} onDragLeave={e => e.currentTarget.contains(e.relatedTarget as Node) || setDropping(false)} onDrop={e => {
      setDropping(false)
      if (!files(e)) return
      e.preventDefault()
      void importFiles([...e.dataTransfer.files])
    }}>
      <header className="top">
        <IconButton icon="back" label={tr('К проектам')} onClick={onHome} />
        <Logo />
        <input className="project-name" aria-label={tr('Название проекта')} value={project.name} onChange={e => setProject({ name: e.target.value })} />
        <span className="saved" role="status" data-busy={!saved || undefined}>{saved ? tr('Сохранено') : tr('Сохраняю…')}</span>
        <IconButton icon="keys" label={tr('Горячие клавиши (?)')} onClick={() => setHelp(true)} />
        <button type="button" className="primary" data-guide="export" aria-disabled={!projectDuration(project)} onClick={() => (projectDuration(project) ? setExporting(true) : notify(tr('Ролик пока пустой. Сначала добавьте видео или фото.')))}><Icon name="upload" size={16} />{tr('Экспорт')}</button>
      </header>
      <SidePanel />
      <Preview />
      <Inspector />
      <Timeline>
        <div className="resizer" role="separator" aria-label={tr('Высота таймлайна')} aria-orientation="horizontal" tabIndex={0} onPointerDown={onResize} onDoubleClick={() => {
          setHeight(0)
          localStorage.removeItem(HEIGHT)
        }} onKeyDown={e => {
          const step = { ArrowUp: 20, ArrowDown: -20 }[e.key]
          if (!step) return
          e.preventDefault()
          resize(e.currentTarget.parentElement!.offsetHeight + step)
        }} />
        <Guide onExport={() => setExporting(true)} />
      </Timeline>
      {help && <Shortcuts onClose={() => setHelp(false)} />}
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      {dropping && <div className="drop">{tr('Отпустите файлы, чтобы добавить их в медиатеку')}</div>}
    </div>
  )
}
