import { useRef, useState } from 'react'
import { GALLERY, onPhone } from '../device.ts'
import { importFiles, pickFiles, report, useStore } from '../store.ts'
import { tr } from '../lang.ts'
import { Icon } from './Icon.tsx'

/** Files for the end of the video: the gallery of a phone or the dialog of Windows. `field` has to be on the page. */
function useAdding() {
  const input = useRef<HTMLInputElement>(null)
  const [picking, setPicking] = useState(false)
  const pick = async () => {
    if (onPhone) return input.current!.click()
    setPicking(true)
    // Without the Windows dialog the ordinary browser one is used; it always makes a copy.
    await pickFiles(true).catch(error => (/Windows/.test(String(error)) ? input.current!.click() : report(error)))
    setPicking(false)
  }
  const field = <input ref={input} type="file" hidden multiple accept={onPhone ? GALLERY : 'video/*,audio/*,image/*'} onChange={e => {
    void importFiles([...(e.target.files ?? [])], true)
    e.target.value = ''
  }} />
  return { pick, picking, field }
}

/** How far the files on their way are: a share while they are copied, null while they are prepared, undefined when there are none. */
function useComing() {
  const uploads = useStore(s => s.uploads)
  const preparing = useStore(s => s.media.some(m => m.status === 'processing'))
  if (!uploads.length) return preparing ? null : undefined
  const sent = uploads.reduce((n, u) => n + u.progress, 0) / uploads.length
  return sent < 1 ? sent : null
}

/** The first step of a new video: one press adds files right to the timeline. */
export function EmptyFrame() {
  const { pick, picking, field } = useAdding()
  const coming = useComing()
  if (coming !== undefined) return (
    <div className="empty-frame" role="status">
      <b>{coming !== null ? tr('Копирую… {0}%', Math.floor(coming * 100)) : tr('Готовлю файл…')}</b>
      <progress value={coming ?? undefined} />
      {onPhone && <span>{tr('Не закрывайте страницу')}</span>}
    </div>
  )
  return (
    <>
      <button type="button" className="empty-frame" data-guide="add" disabled={picking} onPointerDown={e => e.stopPropagation()} onClick={pick}>
        <Icon name="plus" size={34} />
        <b>{tr('Добавить видео')}</b>
        <span>{onPhone ? tr('Нажмите и выберите в галерее видео или фото') : tr('Нажмите или перетащите файлы в окно')}</span>
      </button>
      {field}
    </>
  )
}

/** Right after the last clip: more videos and photos for the end. */
export function AddMore({ left }: { left: number }) {
  const { pick, picking, field } = useAdding()
  const coming = useComing()
  const label = tr('Добавить видео или фото в конец')
  return (
    <>
      <button type="button" className="add-more" style={{ left }} title={label} aria-label={label} disabled={picking || coming !== undefined} onPointerDown={e => e.stopPropagation()} onClick={pick}>
        {coming === undefined ? <Icon name="plus" size={18} /> : coming === null ? '…' : `${Math.floor(coming * 100)}%`}
      </button>
      {field}
    </>
  )
}
