import type { Derived, Media } from '../../shared/types.ts'
import { api } from '../api.ts'
import { derive, report } from '../store.ts'
import { tr } from '../lang.ts'

/** Progress or failure of a processed version of the file. */
export function Processing({ media, kind, onStop }: { media: Media; kind: Derived; onStop: () => void }) {
  const state = media.derived?.[kind]
  if (state?.status === 'processing')
    return (
      <div className="job" role="status">
        <span>{state.progress > 0 ? tr('Обрабатываю… {0}%', Math.round(state.progress * 100)) : tr('Готовлюсь…')}</span>
        <progress value={state.progress || undefined} />
        <button type="button" className="quiet" onClick={() => {
          api.cancelDerive(media.id, kind).catch(report)
          onStop()
        }}>{tr('Остановить')}</button>
      </div>
    )
  if (state?.status === 'error') return <p className="error">{tr(state.error ?? '')} <button type="button" className="quiet" onClick={() => derive(media.id, kind)}>{tr('Попробовать снова')}</button></p>
  return null
}
