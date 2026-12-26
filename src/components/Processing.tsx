import type { Derived, Media } from '../../shared/types.ts'
import { api } from '../api.ts'
import { derive, report } from '../store.ts'

/** Progress or failure of a processed version of the file. */
export function Processing({ media, kind, onStop }: { media: Media; kind: Derived; onStop: () => void }) {
  const state = media.derived?.[kind]
  if (state?.status === 'processing')
    return (
      <div className="job" role="status">
        <span>{state.progress > 0 ? `Обрабатываю… ${Math.round(state.progress * 100)}%` : 'Готовлюсь…'}</span>
        <progress value={state.progress || undefined} />
        <button type="button" className="quiet" onClick={() => {
          api.cancelDerive(media.id, kind).catch(report)
          onStop()
        }}>Остановить</button>
      </div>
    )
  if (state?.status === 'error') return <p className="error">{state.error} <button type="button" className="quiet" onClick={() => derive(media.id, kind)}>Повторить</button></p>
  return null
}
