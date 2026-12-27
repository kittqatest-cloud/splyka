import { useEffect, useRef, useState } from 'react'
import type { ModelState } from '../../shared/types.ts'
import { api, modelRequest } from '../api.ts'
import { tr } from '../lang.ts'

/** Offers to download a part of the program that is needed for the first time. The action goes on when it is ready. */
export function ModelDialog({ request }: { request: NonNullable<ReturnType<typeof modelRequest.get>> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [model, setModel] = useState<ModelState | null>(null)
  const [error, setError] = useState('')
  const load = () => api.models().then(list => setModel(list.find(m => m.id === request.id)!), e => setError(String(e.message)))
  useEffect(() => {
    dialog.current!.showModal()
    void load()
  }, [])
  useEffect(() => {
    if (model?.status === 'ready') return request.finish(true)
    if (model?.status !== 'loading') return
    const timer = setTimeout(load, 700)
    return () => clearTimeout(timer)
  }, [model])

  const loading = model?.status === 'loading'
  const close = () => {
    if (loading) void api.stopModel(request.id).catch(() => {})
    request.finish(false)
  }
  return (
    <dialog ref={dialog} className="export" onCancel={e => {
      e.preventDefault()
      close()
    }}>
      <h2>{loading ? tr('Скачиваю') : tr('Нужно скачать')}</h2>
      <p><b>{model ? tr(model.name) : '…'}</b>{model && tr(', {0} МБ', model.size)}</p>
      {loading ? <><progress value={model.progress} /><p>{Math.floor(model.progress * 100)}%</p></> : <p className="hint">{tr('Скачивается один раз и остаётся на этом компьютере. Потом начатое действие продолжится само.')}</p>}
      {(error || model?.error) && <p className="error">{tr(error || model?.error || '')}</p>}
      <footer>
        <button type="button" onClick={close}>{loading ? tr('Остановить') : tr('Не сейчас')}</button>
        {!loading && <button type="button" className="primary" disabled={!model} onClick={() => api.fetchModel(request.id).then(setModel, e => setError(String(e.message)))}>{tr('Скачать')}</button>}
      </footer>
    </dialog>
  )
}
