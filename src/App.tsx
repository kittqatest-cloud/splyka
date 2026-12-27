import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { api, askModel, modelRequest } from './api.ts'
import { Editor } from './components/Editor.tsx'
import { Home } from './components/Home.tsx'
import { ModelDialog } from './components/ModelDialog.tsx'
import { StorageDialog } from './components/StorageDialog.tsx'
import { closeProject, leaveProject, openProject, report, useStore } from './store.ts'
import { Icon } from './components/Icon.tsx'
import { tr } from './lang.ts'

const idFromHash = () => /^#\/p\/([\w-]+)$/.exec(location.hash)?.[1]

export function App() {
  const [id, setId] = useState(idFromHash)
  const loaded = useStore(s => s.project?.id)
  const notice = useStore(s => s.notice)
  const storageOpen = useStore(s => s.storageOpen)
  const work = useStore(s => s.work)
  const request = useSyncExternalStore(modelRequest.subscribe, modelRequest.get)
  const goHome = useCallback(() => void leaveProject(), [])

  useEffect(() => {
    const onHash = () => setId(idFromHash())
    window.addEventListener('hashchange', onHash)
    api.status().then(s => {
      if (!s.ffmpeg) void askModel('ffmpeg')
    }, report)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    if (!id) return
    openProject(id).catch(error => {
      report(error)
      location.hash = ''
    })
    return () => void closeProject()
  }, [id])

  return (
    <>
      {id ? loaded === id && <Editor onHome={goHome} /> : <Home />}
      {storageOpen && <StorageDialog />}
      {request && <ModelDialog key={request.id} request={request} />}
      {work && (
        <div className="work" role="status">
          <div>
            <b>{work.text}</b>
            <progress value={work.progress || undefined} />
            <button type="button" onClick={work.stop}>{tr('Остановить')}</button>
          </div>
        </div>
      )}
      {notice && (
        <div className="notice" role="status">
          <span>{notice.text}</span>
          {notice.action && <button type="button" onClick={() => {
            notice.action!.run()
            useStore.setState({ notice: null })
          }}>{notice.action.label}</button>}
          <button type="button" className="close" aria-label={tr('Закрыть')} onClick={() => useStore.setState({ notice: null })}><Icon name="close" size={16} /></button>
        </div>
      )}
    </>
  )
}
