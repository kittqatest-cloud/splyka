import { useEffect, useRef, useState } from 'react'
import type { StorageReport } from '../../shared/types.ts'
import { api } from '../api.ts'
import { report, saveNow, useStore } from '../store.ts'
import { megabytes } from './fields.tsx'
import { IconButton } from './Icon.tsx'
import { tr } from '../lang.ts'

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
  const forever = tr('Вернуть будет нельзя. Ваши исходные файлы не изменятся.')

  return (
    <dialog ref={dialog} className="export storage" onClose={() => useStore.setState({ storageOpen: false })}>
      <h2>{tr('Место на диске')}</h2>
      {!data ? <p>{tr('Считаю…')}</p> : (
        <>
          <p>{tr('Копии и обработанные файлы занимают')} {megabytes(total)}{tr('. Свободно на диске')} {megabytes(data.free)}.</p>
          {freed !== null && <p role="status"><b>{tr('Освобождено')} {megabytes(freed)}.</b></p>}
          <ul className="storage-list">
            {data.items.map(item => (
              <li key={item.id}>
                <span title={item.name}>
                  <b>{item.name}</b>
                  <small>{item.linked ? tr('Без копии. ') : ''}{item.projects.length ? tr('В проектах: {0}', item.projects.join(', ')) : tr('Не используется')}</small>
                </span>
                <span>{item.size ? megabytes(item.size) : tr('0 МБ')}</span>
                <IconButton icon="trash" size={16} disabled={item.projects.length > 0} label={item.projects.length ? tr('Файл стоит в проекте, удалить нельзя') : tr('Удалить «{0}» из Splyka', item.name)}
                  onClick={() => run(tr('Удалить «{0}» из Splyka? {1}', item.name, forever), () => api.deleteUnused([item.id]))} />
              </li>
            ))}
            {!data.items.length && <li><small>{tr('Медиатека пуста.')}</small></li>}
          </ul>
          <div className="storage-actions">
            <button type="button" disabled={!unused.length} onClick={() => run(tr('Удалить неиспользуемые файлы: {0} шт., {1}? {2}', unused.length, megabytes(unusedSize), forever), () => api.deleteUnused(unused.map(i => i.id)))}>
              {tr('Удалить неиспользуемые')}{unused.length > 0 && `, ${megabytes(unusedSize)}`}
            </button>
            <button type="button" disabled={!data.trash} onClick={() => run(tr('Очистить корзину Splyka, {0}? Удалённые проекты и файлы пропадут навсегда.', megabytes(data.trash)), api.emptyTrash)}>
              {tr('Очистить корзину')}{data.trash > 0 && `, ${megabytes(data.trash)}`}
            </button>
          </div>
          <p className="hint">{tr('Готовые ролики занимают')} {data.exports ? megabytes(data.exports) : tr('0 МБ')} {tr('и лежат в папке')} {data.folder}{tr('. Отсюда они не удаляются.')}</p>
        </>
      )}
      <footer><button type="button" onClick={() => dialog.current!.close()}>{tr('Закрыть')}</button></footer>
    </dialog>
  )
}
