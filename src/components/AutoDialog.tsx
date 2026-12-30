import { useEffect, useMemo, useRef, useState } from 'react'
import type { AutoStyle, AutoWish } from '../../shared/auto.ts'
import { TUNES } from '../../shared/music.ts'
import type { Aspect, ImportResult } from '../../shared/types.ts'
import { api, mediaUrl } from '../api.ts'
import { autoMake } from '../auto.ts'
import { GALLERY, onPhone } from '../device.ts'
import { importFiles, pickFiles, report, useStore } from '../store.ts'
import { tr } from '../lang.ts'
import { clock, Segmented, Select } from './fields.tsx'
import { Icon } from './Icon.tsx'

const STYLES: [AutoStyle, string, string][] = [
  ['dynamic', tr('Динамичный'), tr('Короткие кадры в ритм, много приёмов и движения')],
  ['warm', tr('Тёплый'), tr('Семья, дети, питомцы: спокойно, с мягкими переходами')],
  ['cinema', tr('Кино'), tr('Замедления, киношный цвет, плавное начало и конец')],
  ['story', tr('Рассказ'), tr('Видео с речью: без пауз, с субтитрами')],
]
const KEY = 'splyka-auto'
type Kept = Pick<AutoWish, 'style' | 'seconds' | 'aspect'>
const kept = (): Kept => {
  try {
    return { style: 'warm', seconds: 30, aspect: '9:16', ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return { style: 'warm', seconds: 30, aspect: '9:16' }
  }
}

/** Files and a few wishes on one screen, everything filled in already: the rest is done by the automatic edit. */
export function AutoDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const media = useStore(s => s.media)
  const uploads = useStore(s => s.uploads)
  const [picked, setPicked] = useState<string[]>([])
  const [wish, setWish] = useState(kept)
  const [music, setMusic] = useState('auto')
  const [title, setTitle] = useState('')
  const set = (change: Partial<Kept>) => setWish(w => ({ ...w, ...change }))
  const files = useMemo(() => media.filter(m => m.kind !== 'audio' && m.status !== 'error' && !m.alpha && !/^(Стикер|Sticker) /.test(m.name)).toReversed(), [media])
  const songs = media.filter(m => m.kind === 'audio' && m.status === 'ready' && !/^Splyka, /.test(m.name) && m.duration > 15)
  useEffect(() => {
    dialog.current!.showModal()
    api.media().then(list => useStore.setState({ media: list }), report)
  }, [])
  /** Everything that was brought takes part, also files that the library had already. */
  const take = (results: ImportResult[]) => {
    const ids = results.map(r => r.media).filter(m => m.kind !== 'audio').map(m => m.id)
    setPicked(list => [...list, ...new Set(ids.filter(id => !list.includes(id)))])
  }

  const add = () => {
    if (onPhone) return input.current!.click()
    pickFiles().then(take, error => (/Windows/.test(String(error)) ? input.current!.click() : report(error)))
  }
  const toggle = (id: string) => setPicked(list => (list.includes(id) ? list.filter(p => p !== id) : [...list, id]))
  const waiting = uploads.length > 0 || media.some(m => picked.includes(m.id) && m.status === 'processing')
  const sent = uploads.reduce((n, u) => n + u.progress, 0) / (uploads.length || 1)
  const start = () => {
    localStorage.setItem(KEY, JSON.stringify(wish))
    dialog.current!.close()
    autoMake({ ...wish, files: picked, music, title, seed: 0 }).catch(report)
  }
  return (
    <dialog ref={dialog} className="export photos auto-dialog" onClose={onClose}>
      <h2>{tr('Автомонтаж')}</h2>
      <div className="photo-grid">
        <button type="button" className="photo-add" onClick={add}><Icon name="plus" size={20} />{tr('Добавить')}</button>
        {files.map(m => (
          <button type="button" key={m.id} aria-pressed={picked.includes(m.id)} title={m.name} onClick={() => toggle(m.id)}>
            {m.status === 'processing' ? <progress /> : <i style={{ backgroundImage: `url(${mediaUrl(m.id, 'thumbs')})` }} data-strip={m.kind === 'video' || undefined} />}
            {m.kind === 'video' && m.status === 'ready' && <small>{clock(m.duration)}</small>}
            {picked.includes(m.id) && <span>✓</span>}
          </button>
        ))}
      </div>
      <input ref={input} type="file" hidden multiple accept={onPhone ? GALLERY : 'video/*,image/*'} onChange={e => {
        void importFiles([...(e.target.files ?? [])], false).then(take)
        e.target.value = ''
      }} />
      <p className="hint">
        {picked.length ? tr('Выбрано: {0}. Лишнее и смазанное Splyka отсеет сама.', picked.length) : tr('Отметьте видео и фото, можно с запасом: лучшие моменты Splyka найдёт сама.')}
        {files.length > 1 && <> <button type="button" className="quiet" onClick={() => setPicked(picked.length ? [] : files.map(f => f.id).toReversed())}>{picked.length ? tr('Снять все') : tr('Выбрать все')}</button></>}
      </p>
      <div className="styles" role="group" aria-label={tr('Стиль')}>
        {STYLES.map(([id, name, about]) => <button type="button" key={id} aria-pressed={wish.style === id} onClick={() => set({ style: id })}><b>{name}</b><small>{about}</small></button>)}
      </div>
      <Segmented label={tr('Длина')} value={wish.seconds} onChange={seconds => set({ seconds })} options={[15, 30, 60, 90].map((s): [number, string] => [s, tr('{0} с', s)])} />
      <Segmented<Aspect> label={tr('Формат')} value={wish.aspect} onChange={aspect => set({ aspect })} options={[['9:16', '9:16'], ['1:1', '1:1'], ['4:5', '4:5'], ['16:9', '16:9']]} />
      <Select label={tr('Музыка')} value={music} onChange={setMusic} options={[['auto', tr('Подобрать под стиль')], ...TUNES.map((t): [string, string] => [`tune:${t.id}`, `${tr(t.name)} (${STYLES.find(s => s[0] === t.style)![1]})`]), ...songs.map((s): [string, string] => [s.id, s.name]), ['', tr('Без музыки')]]} />
      <label className="row"><span>{tr('Заголовок')}</span><input type="text" className="auto-title" maxLength={60} placeholder={tr('Можно не писать')} value={title} onChange={e => setTitle(e.target.value)} /></label>
      <footer>
        <button type="button" onClick={() => dialog.current!.close()}>{tr('Отмена')}</button>
        <button type="button" className="primary" disabled={!picked.length || waiting} onClick={start}>{uploads.length ? tr('Копирую… {0}%', Math.floor(sent * 100)) : waiting ? tr('Готовлю файл…') : tr('Собрать')}</button>
      </footer>
    </dialog>
  )
}

/** The way into the automatic edit, on the first screen. */
export function AutoCard() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="auto-card" onClick={() => setOpen(true)}>
        <Icon name="magic" size={30} />
        <span><b>{tr('Автомонтаж')}</b><small>{tr('Выберите видео и фото, а Splyka сама соберёт готовый ролик')}</small></span>
      </button>
      {open && <AutoDialog onClose={() => setOpen(false)} />}
    </>
  )
}
