import { useEffect, useLayoutEffect, useRef } from 'react'
import { player } from '../engine/player.ts'
import { copySelected, cutSelected, detachSound, duplicateSelected, paste, pasteLook, removeSelected, splitAtPlayhead, useStore } from '../store.ts'
import { Icon, type IconName } from './Icon.tsx'
import { tr } from '../lang.ts'

/** Opens on a right click on a clip. */
export function ClipMenu({ x, y, onClose }: { x: number; y: number; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null)
  const selection = useStore(s => s.selection)
  const under = useStore(s => s.project?.tracks.some(t => t.clips.some(c => selection.includes(c.id) && player.time > c.start + 0.01 && player.time < c.start + c.duration - 0.01)))
  const video = useStore(s => {
    const clip = selection.length === 1 && s.project?.tracks.flatMap(t => t.clips).find(c => c.id === selection[0])
    return clip && clip.type === 'media' && clip.kind === 'video' && s.media.find(m => m.id === clip.mediaId)?.hasAudio ? clip : null
  })
  useLayoutEffect(() => {
    // Stays inside the window.
    const el = menu.current!
    el.style.left = `${Math.min(x, innerWidth - el.offsetWidth - 8)}px`
    el.style.top = `${Math.min(y, innerHeight - el.offsetHeight - 8)}px`
    el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }, [x, y])
  useEffect(() => {
    const outside = (e: Event) => menu.current?.contains(e.target as Node) || onClose()
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('blur', onClose)
    window.addEventListener('wheel', onClose, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('wheel', onClose)
    }
  }, [onClose])
  const items: [IconName, string, string, () => void, boolean?][] = [
    ['split', tr('Разрезать под курсором'), 'S', splitAtPlayhead, !under],
    ['copy', tr('Копировать'), 'Ctrl+C', copySelected],
    ['split', tr('Вырезать'), 'Ctrl+X', cutSelected],
    ['paste', tr('Вставить под курсор'), 'Ctrl+V', paste],
    ['look', tr('Вставить настройки'), 'Ctrl+Shift+V', pasteLook],
    ['copy', tr('Дублировать'), 'Ctrl+D', duplicateSelected],
    ...(video ? [['detach', tr('Отделить звук'), '', () => detachSound(video)] as [IconName, string, string, () => void]] : []),
    ['trash', tr('Удалить'), 'Delete', () => removeSelected(false)],
    ['ripple', tr('Удалить и сдвинуть'), 'Shift+Delete', () => removeSelected(true)],
  ]
  return (
    <div className="menu" role="menu" ref={menu} onContextMenu={e => e.preventDefault()} onKeyDown={e => {
      e.stopPropagation()
      if (e.key === 'Escape' || e.key === 'Tab') return onClose()
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
      if (!step) return
      e.preventDefault()
      const all = [...menu.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
      all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length].focus()
    }}>
      {items.map(([icon, name, key, run, off]) => (
        <button type="button" role="menuitem" key={name} disabled={off} onClick={() => {
          run()
          onClose()
        }}><Icon name={icon} size={16} /><span>{name}</span>{key && <kbd>{key}</kbd>}</button>
      ))}
    </div>
  )
}
