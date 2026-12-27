import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { clipEnd, toSrt } from '../../shared/timeline.ts'
import type { Media, MediaClip, TextClip, TextStyle, TranscribeJob } from '../../shared/types.ts'
import { api, askModel, mediaUrl } from '../api.ts'
import { onPhone } from '../device.ts'
import { drawFrame } from '../engine/compositor.ts'
import { player } from '../engine/player.ts'
import { loadFonts } from '../fonts.ts'
import { baseTransform, CAPTION_PRESETS, TITLE_PRESETS } from '../presets.ts'
import { addMedia, addText, importFiles, notify, openStorage, pickFiles, placeCaptions, removeMedia, report, setStyle, setText, useStore, type Panel } from '../store.ts'
import { clock, Segmented, Select } from './fields.tsx'
import { Icon, IconButton } from './Icon.tsx'
import { MEDIA_DRAG } from './Timeline.tsx'
import { LANGUAGES } from './languages.ts'
import { PhotoDialog } from './PhotoDialog.tsx'
import { StickersPanel } from './StickersPanel.tsx'
import { VoicePanel } from './VoicePanel.tsx'
import { WordsPanel } from './WordsPanel.tsx'
import { tr } from '../lang.ts'

/** Without the general word for pictures an iPhone gives its photos as JPEG, not HEIC. No sound here: then it offers the gallery first. */
const GALLERY = 'video/*,image/jpeg,image/png,image/webp'

const TABS: [Panel, string, string][] = [['media', tr('Медиа'), tr('Медиатека')], ['text', tr('Текст'), tr('Текст')], ['captions', tr('Субтитры'), tr('Автоматические субтитры')], ['words', tr('По тексту'), tr('Монтаж по тексту')], ['voice', tr('Голос'), tr('Озвучка и запись голоса')], ['stickers', tr('Стикеры'), tr('Стикеры')]]

export function SidePanel() {
  const panel = useStore(s => s.panel)
  const sheet = useStore(s => s.sheet)
  // On a phone the same button opens the panel and closes it.
  const open = (id: Panel) => useStore.setState(s => ({ panel: id, sheet: s.sheet === 'panel' && s.panel === id ? null : 'panel' }))
  return (
    <aside className="side" data-sheet={sheet === 'panel' || undefined}>
      <nav className="rail" role="tablist" aria-orientation="vertical">
        {TABS.map(([id, name]) => <button type="button" role="tab" key={id} aria-selected={panel === id} onClick={() => open(id)}><Icon name={id} size={21} />{name}</button>)}
      </nav>
      <div className="side-body">
        <SheetClose />
        <h2>{TABS.find(t => t[0] === panel)![2]}</h2>
        {panel === 'media' && <MediaPanel />}
        {panel === 'text' && <TextPanel />}
        {panel === 'voice' && <VoicePanel />}
        {panel === 'words' && <WordsPanel />}
        {panel === 'stickers' && <StickersPanel />}
        <CaptionsPanel hidden={panel !== 'captions'} />
      </div>
    </aside>
  )
}

/** Seen only on a narrow screen, where panels lie over the timeline. */
export const SheetClose = () => <div className="sheet-close"><IconButton icon="close" label={tr('Закрыть')} onClick={() => useStore.setState({ sheet: null })} /></div>

function MediaPanel() {
  const media = useStore(s => s.media)
  const uploads = useStore(s => s.uploads)
  const input = useRef<HTMLInputElement>(null)
  const sounds = useRef<HTMLInputElement>(null)
  const [picking, setPicking] = useState(false)
  const [photos, setPhotos] = useState(false)
  const pick = async () => {
    setPicking(true)
    // Without the Windows dialog the ordinary browser one is used; it always makes a copy.
    await pickFiles().catch(error => (/Windows/.test(String(error)) ? input.current!.click() : report(error)))
    setPicking(false)
  }
  return (
    <>
      <button type="button" className="wide add" disabled={picking} onClick={onPhone ? () => input.current!.click() : pick}><Icon name={onPhone ? 'image' : 'plus'} size={16} />{picking ? tr('Выберите файлы в окне Windows') : onPhone ? tr('Из галереи') : tr('Добавить файлы')}</button>
      {onPhone && <button type="button" className="wide" onClick={() => sounds.current!.click()}><Icon name="plus" size={16} />{tr('Музыка и файлы')}</button>}
      {onPhone && <input ref={sounds} type="file" hidden multiple accept="audio/*,.mp3,.m4a,.wav,.aac,.flac,.mp4,.mov" onChange={e => {
        void importFiles([...(e.target.files ?? [])])
        e.target.value = ''
      }} />}
      <input ref={input} type="file" hidden multiple accept={onPhone ? GALLERY : 'video/*,audio/*,image/*,.mkv,.mov,.avi,.flac,.m4a'} onChange={e => {
        void importFiles([...(e.target.files ?? [])])
        e.target.value = ''
      }} />
      {!media.length && !uploads.length && <p className="hint">{onPhone ? tr('Можно отметить сразу много видео и фото. Они копируются на компьютер: не закрывайте страницу и не блокируйте телефон, пока идёт передача.') : tr('Видео, музыка и картинки. Кнопка добавляет файлы с этого диска без копирования. Если перетащить файл в окно, будет сделана копия. Медиатека общая для всех проектов.')}</p>}
      {(media.length > 0 || onPhone) && <button type="button" className="wide" onClick={() => setPhotos(true)}><Icon name="image" size={16} />{tr('Ролик из фото')}</button>}
      {photos && <PhotoDialog onClose={() => setPhotos(false)} />}
      <ul className="media-list">
        {uploads.map(u => <li key={u.id} className="busy"><div className="thumb"><progress value={u.progress} aria-label={tr('Передача файла')} /></div><b>{u.name}</b><small>{u.progress < 1 ? tr('Копирую… {0}%', Math.floor(u.progress * 100)) : tr('Готовлю файл…')}</small></li>)}
        {media.toReversed().map(m => <MediaItem key={m.id} media={m} />)}
      </ul>
      {media.length > 0 && !onPhone && <button type="button" className="quiet" onClick={openStorage}>{tr('Место на диске')}</button>}
    </>
  )
}

function MediaItem({ media: m }: { media: Media }) {
  const ready = m.status === 'ready'
  const picture = m.kind === 'image' ? `url(${mediaUrl(m.id)})` : m.kind === 'video' && ready ? `url(${mediaUrl(m.id, 'thumbs')})` : undefined
  return (
    <li draggable={ready} data-error={m.status === 'error' || undefined} title={m.name} onDoubleClick={() => addMedia(m)} onDragStart={e => {
      e.dataTransfer.setData(MEDIA_DRAG, m.id)
      e.dataTransfer.effectAllowed = 'copy'
    }}>
      <div className="thumb" style={{ backgroundImage: ready ? picture : undefined, backgroundSize: m.kind === 'image' ? 'cover' : 'auto 100%' }}>
        {m.kind === 'audio' && <Icon name="music" size={22} />}
        {ready && m.kind !== 'image' && <span>{clock(m.duration)}</span>}
        {m.status === 'processing' && <progress value={m.progress || undefined} aria-label={tr('Обработка файла')} />}
      </div>
      <b>{m.name}</b>
      <small>{m.status === 'processing' ? tr('Готовлю файл…') : m.status === 'error' ? tr(m.error ?? '') : m.kind === 'audio' ? tr('Звук') : `${m.width}×${m.height}`}</small>
      <div className="media-actions">
        {ready && <IconButton icon="plus" size={16} label={tr('Поставить «{0}» на таймлайн', m.name)} onClick={() => addMedia(m)} />}
        {m.status !== 'processing' && <IconButton icon="trash" size={15} label={tr('Убрать «{0}» из медиатеки', m.name)} onClick={() => confirm(tr('Убрать «{0}» из медиатеки? Он останется в корзине Splyka.', m.name)) && removeMedia(m.id)} />}
      </div>
    </li>
  )
}

/** Preset picture drawn by the same code as the video. */
function PresetTile({ name, style, sample, onClick }: { name: string; style: TextStyle; sample: string; onClick: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    void loadFonts([style]).then(() => {
      const canvas = ref.current
      if (!canvas) return
      const words = sample.split(' ')
      const clip: TextClip = {
        id: 'p', type: 'text', start: 0, duration: 10, fadeIn: 0, fadeOut: 0, text: sample, transform: baseTransform(),
        style: { ...style, size: Math.min(0.42, style.size * 2.7), animation: 'none', maxWidth: 0.95 },
        words: style.activeWord === 'none' ? undefined : words.map((text, i) => ({ text, start: i, end: i + 1 })),
      }
      drawFrame(canvas.getContext('2d', { alpha: false })!, canvas.width, canvas.height, {
        id: '', name: '', aspect: '16:9', fps: 30, background: '#3a4046', createdAt: 0, updatedAt: 0,
        tracks: [{ id: 't', kind: 'text', name: '', muted: false, hidden: false, clips: [clip] }],
      }, 1.5, () => null)
    })
  }, [style, sample])
  return (
    <button type="button" className="preset" onClick={onClick}>
      <canvas ref={ref} width={264} height={132} />
      <span>{name}</span>
    </button>
  )
}

function TextPanel() {
  return (
    <>
      <p className="hint">{tr('Текст появится там, где стоит курсор таймлайна.')}</p>
      <div className="presets">
        {TITLE_PRESETS.map(p => <PresetTile key={p.name} name={p.name} style={p.style} sample={tr('Ваш текст')} onClick={() => addText(p.style, tr('Ваш текст'))} />)}
      </div>
    </>
  )
}

function CaptionsPanel({ hidden }: { hidden: boolean }) {
  const project = useStore(s => s.project)!
  const selection = useStore(s => s.selection)
  const [source, setSource] = useState<'video' | 'all' | 'selected'>('video')
  const [language, setLanguage] = useState('auto')
  const [perLine, setPerLine] = useState(4)
  const [preset, setPreset] = useState(CAPTION_PRESETS[1])
  const [job, setJob] = useState<TranscribeJob | null>(null)
  const track = project.tracks.find(t => t.captions)
  const captions = (track?.clips ?? []) as TextClip[]
  const running = job?.status === 'running'

  const start = async () => {
    const sounding = project.tracks.filter(t => !t.muted).flatMap(t => t.clips.filter((c): c is MediaClip => c.type === 'media' && c.kind !== 'image').map(clip => ({ clip, kind: t.kind })))
    const clips = sounding.filter(({ clip, kind }) => source === 'all' || (source === 'video' ? kind === 'video' : selection.includes(clip.id))).map(s => s.clip)
    if (!clips.length) return notify(source === 'selected' ? tr('Выделите на таймлайне клип со звуком.') : tr('На таймлайне нет клипов со звуком.'))
    try {
      let current = await api.transcribe(clips, language)
      setJob(current)
      while (current.status === 'running') {
        await new Promise(r => setTimeout(r, 500))
        current = await api.transcribeJob(current.id)
        setJob(current)
      }
      if (useStore.getState().project?.id !== project.id) return
      if (current.status === 'error') {
        if (current.need && (await askModel(current.need))) return void start()
        if (current.error !== 'Остановлено') notify(current.error!)
      } else if (!current.result!.words.length) notify(tr('Речь не найдена.'))
      else placeCaptions(current.result!.words, perLine, preset.style, Math.min(...clips.map(c => c.start)), Math.max(...clips.map(clipEnd)))
    } catch (error) {
      report(error)
    } finally {
      setJob(null)
    }
  }

  const applyPreset = (p: (typeof CAPTION_PRESETS)[number]) => {
    setPreset(p)
    if (captions[0]) setStyle(captions[0].id, p.style)
  }
  const saveSrt = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([toSrt(captions)], { type: 'application/x-subrip' }))
    a.download = `${project.name}.srt`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  if (hidden) return null
  return (
    <>
      <Select label={tr('Источник')} value={source} onChange={setSource} options={[['video', tr('Звук видео')], ['all', tr('Все дорожки')], ['selected', tr('Выделенные клипы')]]} />
      <Select label={tr('Язык')} value={language} onChange={setLanguage} options={LANGUAGES} />
      <Segmented label={tr('Слов в кадре')} value={perLine} onChange={setPerLine} options={[[1, '1'], [2, '2'], [4, '4'], [7, '7']]} />
      {running ? (
        <div className="job" role="status">
          <span>{tr(job.stage)}… {job.progress > 0 && `${Math.round(job.progress * 100)}%`}</span>
          <progress value={job.progress || undefined} />
          <button type="button" className="quiet" onClick={() => api.cancelTranscribe(job.id).catch(report)}>{tr('Остановить')}</button>
        </div>
      ) : (
        <button type="button" className={captions.length ? 'wide' : 'wide add'} onClick={start}>{captions.length ? tr('Распознать заново') : tr('Создать субтитры')}</button>
      )}
      <h3 className="sub">{tr('Стиль')}</h3>
      <div className="presets">
        {CAPTION_PRESETS.map(p => <PresetTile key={p.name} name={p.name} style={p.style} sample={tr('слово за словом')} onClick={() => applyPreset(p)} />)}
      </div>
      {captions.length > 0 && (
        <>
          <div className="sub-head">
            <h3 className="sub">{tr('Текст')}</h3>
            <button type="button" className="quiet" onClick={saveSrt}>{tr('Сохранить SRT')}</button>
          </div>
          <CaptionList captions={captions} />
        </>
      )}
    </>
  )
}

function CaptionList({ captions }: { captions: TextClip[] }) {
  const current = useSyncExternalStore(player.subscribe, () => captions.find(c => player.time >= c.start && player.time < clipEnd(c))?.id)
  const rows = useMemo(() => captions.map(c => (
    <li key={c.id} data-current={c.id === current || undefined}>
      <button type="button" className="quiet" onClick={() => player.seek(c.start + 0.001)}>{clock(c.start)}</button>
      <input aria-label={tr('Субтитр на {0}', clock(c.start))} value={c.text} onChange={e => setText(c.id, e.target.value)}
        onFocus={() => useStore.setState({ selection: [c.id] })} />
    </li>
  )), [captions, current])
  return <ol className="caption-list">{rows}</ol>
}
