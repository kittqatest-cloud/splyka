import { useEffect, useRef, useState } from 'react'
import type { StorageReport } from '../../shared/types.ts'
import { api } from '../api.ts'
import { report, saveNow, useStore } from '../store.ts'
import { megabytes } from './fields.tsx'
import { IconButton } from './Icon.tsx'

export function StorageDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [data, setData] = useState<StorageReport | null>(null)
  const [freed, setFreed] = useState<number | null>(null)
  const load = () => api.storage().then(setData, report)
  useEffect(() => {
    dialog.current!.showModal()
    // The report reads projects from the disk, so the open one is saved first.
    void saveNow().then(load)
  }, [])

  const unused = data?.items.filter(i => !i.projects.length) ?? []
  const total = data?.items.reduce((n, i) => n + i.size, 0) ?? 0
  const unusedSize = unused.reduce((n, i) => n + i.size, 0)

  const run = async (question: string, action: () => Promise<{ freed: number }>) => {
    if (!confirm(question)) return
    try {
      const result = await action()
      setFreed(result.freed)
      const media = await api.media()
      useStore.setState({ media })
      await load()
    } catch (error) {
      report(error)
    }
  }
  const forever = 'Вернуть будет нельзя. Ваши исходные файлы не изменятся.'

  return (
    <dialog ref={dialog} className="export storage" onClose={() => useStore.setState({ storageOpen: false })}>
      <h2>Место на диске</h2>
      {!data ? <p>Считаю…</p> : (
        <>
          <p>Копии и обработанные файлы занимают {megabytes(total)}. Свободно на диске {megabytes(data.free)}.</p>
          {freed !== null && <p role="status"><b>Освобождено {megabytes(freed)}.</b></p>}
          <ul className="storage-list">
            {data.items.map(item => (
              <li key={item.id}>
                <span title={item.name}>
                  <b>{item.name}</b>
                  <small>{item.linked ? 'Без копии. ' : ''}{item.projects.length ? `В проектах: ${item.projects.join(', ')}` : 'Не используется'}</small>
                </span>
                <span>{item.size ? megabytes(item.size) : '0 МБ'}</span>
                <IconButton icon="trash" size={16} disabled={item.projects.length > 0} label={item.projects.length ? 'Файл стоит в проекте, удалить нельзя' : `Удалить «${item.name}» из «Склейки»`}
                  onClick={() => run(`Удалить «${item.name}» из «Склейки»? ${forever}`, () => api.deleteUnused([item.id]))} />
              </li>
            ))}
            {!data.items.length && <li><small>Медиатека пуста.</small></li>}
          </ul>
          <div className="storage-actions">
            <button type="button" disabled={!unused.length} onClick={() => run(`Удалить неиспользуемые файлы: ${unused.length} шт., ${megabytes(unusedSize)}? ${forever}`, () => api.deleteUnused(unused.map(i => i.id)))}>
              Удалить неиспользуемые{unused.length > 0 && `, ${megabytes(unusedSize)}`}
            </button>
            <button type="button" disabled={!data.trash} onClick={() => run(`Очистить корзину «Склейки», ${megabytes(data.trash)}? Удалённые проекты и файлы пропадут навсегда.`, api.emptyTrash)}>
              Очистить корзину{data.trash > 0 && `, ${megabytes(data.trash)}`}
            </button>
          </div>
          <p className="hint">Готовые ролики занимают {data.exports ? megabytes(data.exports) : '0 МБ'} и лежат в data/exports, отсюда они не удаляются.</p>
        </>
      )}
      <footer><button type="button" onClick={() => dialog.current!.close()}>Закрыть</button></footer>
    </dialog>
  )
}
