// Makes a video out of a pile of photos.
import { useEffect, useMemo, useRef, useState } from 'react'
import { frameSize } from '../../shared/timeline.ts'
import type { ShowOptions } from '../../shared/photos.ts'
import { mediaUrl } from '../api.ts'
import { onPhone } from '../device.ts'
import { buildShow, importFiles, pickFiles, report, useStore } from '../store.ts'
import { Check, clock, Select, Slider } from './fields.tsx'
import { locale, tr } from '../lang.ts'

export function PhotoDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const project = useStore(s => s.project)!
  const media = useStore(s => s.media)
  const photos = useMemo(() => media.filter(m => m.kind === 'image' && m.status === 'ready' && !/^(Стикер|Sticker) /.test(m.name)).toSorted((a, b) => a.name.localeCompare(b.name, locale, { numeric: true })), [media])
  const songs = media.filter(m => m.hasAudio && m.kind === 'audio' && m.status === 'ready')
  const [picked, setPicked] = useState<string[]>(() => {
    const used = new Set(project.tracks.flatMap(t => t.clips.flatMap(c => (c.type === 'media' ? [c.mediaId] : []))))
    return photos.filter(p => !used.has(p.id)).map(p => p.id)
  })
  const [song, setSong] = useState('')
  const [seconds, setSeconds] = useState(3)
  const [onBeat, setOnBeat] = useState(true)
  const [motion, setMotion] = useState(true)
  const [transition, setTransition] = useState<ShowOptions['transition']>('dissolve')
  const [busy, setBusy] = useState(false)
  useEffect(() => dialog.current!.showModal(), [])
  // Photos added from this window are taken at once.
  const known = useRef(new Set(photos.map(p => p.id)))
  useEffect(() => {
    const fresh = photos.filter(p => !known.current.has(p.id)).map(p => p.id)
    if (!fresh.length) return
    fresh.forEach(id => known.current.add(id))
    setPicked(p => [...p, ...fresh])
  }, [photos])

  const add = () => {
    if (onPhone) return input.current!.click()
    pickFiles().catch(error => (/Windows/.test(String(error)) ? input.current!.click() : report(error)))
  }
  const size = frameSize(project.aspect, 1080)
  const start = async () => {
    setBusy(true)
    try {
      await buildShow(picked.map(id => photos.find(p => p.id === id)!).filter(Boolean), songs.find(s => s.id === song) ?? null, { seconds, onBeat, motion, transition })
      dialog.current!.close()
    } catch (error) {
      report(error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <dialog ref={dialog} className="export photos" onClose={onClose}>
      <h2>{tr('Ролик из фото')}</h2>
      <div className="photo-grid">
        <button type="button" className="photo-add" onClick={add}>{tr('Добавить фото')}</button>
        {photos.map(p => {
          const n = picked.indexOf(p.id)
          return (
            <button type="button" key={p.id} aria-pressed={n >= 0} title={p.name} onClick={() => setPicked(list => (n >= 0 ? list.filter(id => id !== p.id) : [...list, p.id]))}>
              <img src={mediaUrl(p.id, 'thumbs')} alt={p.name} loading="lazy" />{n >= 0 && <span>{n + 1}</span>}
            </button>
          )
        })}
      </div>
      <input ref={input} type="file" hidden multiple accept="image/jpeg,image/png,image/webp" onChange={e => {
        void importFiles([...(e.target.files ?? [])], false)
        e.target.value = ''
      }} />
      {photos.length > 0 && <p className="hint">{tr('Цифры показывают порядок. Он меняется, если снять фото и выбрать снова.')} <button type="button" className="quiet" onClick={() => setPicked(picked.length ? [] : photos.map(p => p.id))}>{picked.length ? tr('Снять все') : tr('Выбрать все')}</button></p>}
      <Slider label={tr('Фото на экране')} unit={tr('с')} min={0.5} max={8} step={0.5} value={seconds} onChange={setSeconds} />
      <Select label={tr('Музыка')} value={song} onChange={setSong} options={[['', songs.length ? tr('Без музыки') : tr('Добавьте музыку в медиатеку')], ...songs.map((s): [string, string] => [s.id, s.name])]} />
      {song && <Check label={tr('Менять фото под ритм')} value={onBeat} onChange={setOnBeat} />}
      <Select<ShowOptions['transition']> label={tr('Переходы')} value={transition} onChange={setTransition} options={[['dissolve', tr('Растворение')], ['mix', tr('Разные')], ['zoom', tr('Наезд')], ['slide', tr('Сдвиг')], ['none', tr('Без переходов')]]} />
      <Check label={tr('Медленное движение камеры')} value={motion} onChange={setMotion} />
      <p className="summary">{picked.length} {tr('фото, примерно')} {clock(picked.length * seconds)}, {size.width}×{size.height}{tr('. Клипы встанут после того, что уже есть на таймлайне.')}</p>
      <footer>
        <button type="button" onClick={() => dialog.current!.close()}>{tr('Отмена')}</button>
        <button type="button" className="primary" disabled={!picked.length || busy} onClick={start}>{busy ? tr('Слушаю музыку…') : tr('Собрать')}</button>
      </footer>
    </dialog>
  )
}
