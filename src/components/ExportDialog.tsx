import { useEffect, useRef, useState } from 'react'
import { frameSize, projectDuration } from '../../shared/timeline.ts'
import { api } from '../api.ts'
import { videoMade } from './Guide.tsx'
import { onPhone } from '../device.ts'
import { bitrate, exportProject, supported, type ExportOptions } from '../engine/exporter.ts'
import { player } from '../engine/player.ts'
import { isWaiting } from '../parts.ts'
import { report, saveNow, setProject, useStore } from '../store.ts'
import { clock, megabytes, Check, Segmented, Select } from './fields.tsx'
import { tr } from '../lang.ts'

type Result = Awaited<ReturnType<typeof exportProject>>

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useStore(s => s.project)!
  const media = useStore(s => s.media)
  const waiting = project.tracks.some(t => t.clips.some(c => c.type === 'media' && isWaiting(c, media.find(m => m.id === c.mediaId))))
  const dialog = useRef<HTMLDialogElement>(null)
  const abort = useRef<AbortController | null>(null)
  const [options, setOptions] = useState<ExportOptions>({ shortSide: 1080, fps: project.fps, quality: 'good', codec: 'avc' })
  const [ok, setOk] = useState<boolean | null>(null)
  const [progress, setProgress] = useState<{ done: number; stage: string; left: number | null } | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const change = (c: Partial<ExportOptions>) => setOptions(o => ({ ...o, ...c }))
  const size = frameSize(project.aspect, options.shortSide)
  const seconds = projectDuration(project)

  useEffect(() => {
    dialog.current!.showModal()
    player.pause()
    return () => abort.current?.abort()
  }, [])
  useEffect(() => {
    let alive = true
    // The computer encodes for a phone and can do any of the sizes.
    if (onPhone) return setOk(true)
    setOk(null)
    supported(project, options).then(v => alive && setOk(v))
    return () => void (alive = false)
  }, [options, project])

  /** The computer makes the video, this page only watches. */
  const onComputer = async (onProgress: (done: number, stage: string) => void, signal: AbortSignal): Promise<Result> => {
    await saveNow()
    let job = await api.startRender(project.id, options)
    signal.addEventListener('abort', () => void api.cancelRender(job.id).catch(() => {}))
    while (job.status === 'running') {
      await new Promise(r => setTimeout(r, 700))
      signal.throwIfAborted()
      // A short loss of Wi‑Fi does not stop the work.
      job = await api.renderJob(job.id).catch(() => job)
      onProgress(job.progress, job.stage)
    }
    if (!job.result) throw new Error(job.error)
    return job.result
  }

  const start = async () => {
    abort.current = new AbortController()
    setError('')
    setProgress({ done: 0, stage: tr('Готовлю'), left: null })
    const began = performance.now()
    try {
      const show = (done: number, stage: string) => {
        const spent = (performance.now() - began) / 1000
        setProgress({ done, stage, left: spent > 2 && done > 0.02 ? (spent / done) * (1 - done) : null })
      }
      setResult(await (onPhone ? onComputer(show, abort.current.signal) : exportProject(project, media, options, show, abort.current.signal)))
      videoMade(project.id)
    } catch (e) {
      if (!abort.current.signal.aborted) {
        console.error(e)
        setError(e instanceof Error ? e.message : String(e))
      }
    } finally {
      setProgress(null)
    }
  }

  return (
    <dialog ref={dialog} className="export" onClose={onClose} onCancel={e => progress && e.preventDefault()}>
      {result ? (
        <>
          <h2>{tr('Ролик готов')}</h2>
          <video src={`/exports/${encodeURIComponent(result.file)}`} controls playsInline />
          <p>{result.file}<br /><small>{result.width}×{result.height}, {megabytes(result.size)}. {onPhone ? tr('Копия осталась на компьютере.') : tr('Лежит в папке {0}.', result.folder)}</small></p>
          {onPhone && <p className="hint">{tr('На iPhone файл попадёт в «Файлы»: откройте его там и выберите «Поделиться», затем «Сохранить видео».')}</p>}
          <footer>
            <button type="button" onClick={() => dialog.current!.close()}>{tr('Закрыть')}</button>
            <a className={onPhone ? 'button primary' : 'button'} href={`/exports/${encodeURIComponent(result.file)}`} download={result.file}>{tr('Скачать')}</a>
            {!onPhone && <button type="button" className="primary" onClick={() => api.reveal(result.file).catch(report)}>{tr('Показать в папке')}</button>}
          </footer>
        </>
      ) : progress ? (
        <>
          <h2>{tr(progress.stage)}</h2>
          <progress value={progress.done} />
          <p>{Math.floor(progress.done * 100)}%{progress.left !== null && tr(', осталось около {0}', clock(progress.left))}</p>
          <p className="hint">{onPhone ? tr('Ролик собирает компьютер. Телефон можно отложить, но страницу не закрывайте.') : tr('Не закрывайте вкладку до конца экспорта.')}</p>
          <footer><button type="button" onClick={() => abort.current?.abort()}>{tr('Остановить')}</button></footer>
        </>
      ) : (
        <>
          <h2>{tr('Экспорт')}</h2>
          <Segmented label={tr('Разрешение')} value={options.shortSide} onChange={shortSide => change({ shortSide })} options={[[720, '720p'], [1080, '1080p'], [1440, '2K'], [2160, '4K']]} />
          <Segmented label={tr('Кадров в секунду')} value={options.fps} onChange={fps => change({ fps })} options={[[24, '24'], [25, '25'], [30, '30'], [50, '50'], [60, '60']]} />
          <Segmented label={tr('Качество')} value={options.quality} onChange={quality => change({ quality })} options={[['small', tr('Меньше файл')], ['good', tr('Хорошее')], ['best', tr('Максимум')]]} />
          <Select label={tr('Кодек')} value={options.codec} onChange={codec => change({ codec })} options={[['avc', tr('H.264, открывается везде')], ['hevc', tr('HEVC, файл меньше')]]} />
          <Check label={tr('Громкость как в соцсетях')} value={!!project.loud} onChange={loud => setProject({ loud })} />
          <p className="summary">{size.width}×{size.height}, {clock(seconds)}{tr(', примерно')} {megabytes((bitrate(size, options) + 256000) / 8 * seconds)}{tr('. Без водяного знака.')}</p>
          {ok === false && <p className="error">{tr('Этот браузер не умеет кодировать такой размер выбранным кодеком. Возьмите H.264 или меньшее разрешение.')}</p>}
          {waiting && <p className="error">{tr('Клип ещё обрабатывается: удаление фона или очистка звука не закончены. Экспорт откроется, когда всё будет готово.')}</p>}
          {error && <p className="error">{tr('Экспорт не удался:')} {error}</p>}
          <footer>
            <button type="button" onClick={() => dialog.current!.close()}>{tr('Отмена')}</button>
            <button type="button" className="primary" disabled={!ok || waiting} onClick={start}>{tr('Экспортировать')}</button>
          </footer>
        </>
      )}
    </dialog>
  )
}
