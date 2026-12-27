// Editing by text: what is said on a track, as words that can be cut out.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react'
import { findFillers, findPauses, pauseRanges, wordRange, wordsOnTrack, type Range } from '../../shared/speech.ts'
import { clipEnd } from '../../shared/timeline.ts'
import type { MediaClip, Track } from '../../shared/types.ts'
import { askModel } from '../api.ts'
import { player } from '../engine/player.ts'
import { CAPTION_PRESETS } from '../presets.ts'
import { heardVersion, loadPeaks, loadWords, loudnessOf, wordsOf } from '../sound.ts'
import { cutTimes, notify, placeCaptions, report, useStore, writeDown } from '../store.ts'
import { Check, Select, Slider } from './fields.tsx'
import { LANGUAGES } from './languages.ts'
import { decimal as comma, tr } from '../lang.ts'

const talking = (track: Track) => track.clips.filter((c): c is MediaClip => c.type === 'media' && c.kind !== 'image')

// Kept outside, so that a visit to another panel does not lose the choice.
let keptTrack = ''
let keptLanguage = 'auto'
let keptMin = 0.6
let keptCloser = false

export function WordsPanel() {
  const project = useStore(s => s.project)!
  const media = useStore(s => s.media)
  const version = useSyncExternalStore(heardVersion.subscribe, heardVersion.get)
  const [trackId, setTrackId] = useState(keptTrack)
  const [language, setLanguage] = useState(keptLanguage)
  const [min, setMin] = useState(keptMin)
  const [closer, setCloser] = useState(keptCloser)
  const [job, setJob] = useState<{ progress: number; stage: string; stop: () => void } | null>(null)
  const [chosen, setChosen] = useState<{ from: number; to: number } | null>(null)
  const [off, setOff] = useState<string[]>([])

  const heard = (c: MediaClip) => media.find(m => m.id === c.mediaId)?.hasAudio
  const tracks = project.tracks.filter(t => !t.locked && talking(t).some(heard))
  /** How much a track looks like speech: recognised words tell it for sure, music under a voice or on the beat is not it. */
  const speech = (t: Track) => {
    const files = talking(t).flatMap(c => media.find(m => m.id === c.mediaId) ?? [])
    return (files.some(m => m.spoken) ? 8 : 0) + (t.kind === 'video' ? 4 : 0) - (talking(t).some(c => c.duck !== undefined) ? 6 : 0) + (files.length > 1 ? 1 : 0)
  }
  const track = tracks.find(t => t.id === trackId) ?? tracks.toSorted((a, b) => speech(b) - speech(a))[0]
  const files = useMemo(() => [...new Set((track ? talking(track) : []).map(c => c.mediaId))].map(id => media.find(m => m.id === id)).filter(m => m?.hasAudio && m.status === 'ready').map(m => m!), [track, media])
  const silent = files.filter(m => !m.spoken)
  useEffect(() => {
    keptTrack = trackId
    keptLanguage = language
    keptMin = min
    keptCloser = closer
  }, [trackId, language, min, closer])
  useEffect(() => {
    void loadWords(files)
    for (const m of files) if (m.spoken) void loadPeaks(m.id)
  }, [files])

  const words = useMemo(() => (track ? wordsOnTrack(track, wordsOf) : []), [track, version])
  const pauses = useMemo(() => (track ? findPauses(track, words, min, loudnessOf) : []), [track, words, min, version])
  const fillers = useMemo(() => findFillers(words), [words])
  useEffect(() => setChosen(null), [words])

  const start = async () => {
    const abort = new AbortController()
    const list = silent.length ? silent : files
    setJob({ progress: 0, stage: tr('Готовлю звук'), stop: () => abort.abort() })
    try {
      for (const [i, m] of list.entries()) {
        const go = () => writeDown(m.id, language, (p, stage) => setJob({ progress: (i + p) / list.length, stage, stop: () => abort.abort() }), abort.signal)
        await go().catch(async error => {
          if (error.need && (await askModel(error.need))) return go()
          throw error
        })
        if (abort.signal.aborted) return
      }
      if (list.every(m => !wordsOf(m.id)?.length)) notify(tr('Речь не найдена.'))
    } catch (error) {
      if (!abort.signal.aborted) report(error)
    } finally {
      setJob(null)
    }
  }

  if (!track) return <p className="hint">{tr('Поставьте на таймлайн видео или запись с речью. Здесь появится текст: удалите слово, и оно вырежется из ролика.')}</p>
  const cut = (ranges: Range[]) => cutTimes(track.id, ranges, closer)
  const first = chosen && Math.min(chosen.from, chosen.to)
  const last = chosen && Math.max(chosen.from, chosen.to)
  const removeChosen = () => first !== null && last !== null && words[last] && cut([wordRange(words, first, last)])
  const saved = pauseRanges(pauses).reduce((n, [a, b]) => n + b - a, 0)
  const picked = fillers.filter(f => (f.safe ? !off.includes(f.name) : off.includes(`+${f.name}`)))
  const toggle = (name: string, safe: boolean) => {
    const key = safe ? name : `+${name}`
    setOff(o => (o.includes(key) ? o.filter(k => k !== key) : [...o, key]))
  }

  return (
    <>
      {(silent.length > 0 || !words.length) && <Select label={tr('Язык')} value={language} onChange={setLanguage} options={LANGUAGES} />}
      {job ? (
        <div className="job" role="status">
          <span>{tr(job.stage)}… {job.progress > 0 && `${Math.round(job.progress * 100)}%`}</span>
          <progress value={job.progress || undefined} />
          <button type="button" className="quiet" onClick={job.stop}>{tr('Остановить')}</button>
        </div>
      ) : (silent.length > 0 || !words.length) && (
        <>
          <button type="button" className="wide add" onClick={start}>{words.length ? tr('Распознать новые клипы') : tr('Распознать речь')}</button>
          {!words.length && <p className="hint">{tr('Речь превратится в текст. Удаляйте слова, и они вырежутся из видео, а остальное сдвинется.')}</p>}
        </>
      )}
      {words.length > 0 && (
        <>
          <div className="trim-box">
            <div className="sub-head"><h3 className="sub">{tr('Паузы')}</h3><small>{pauses.length ? tr('{0}, вместе {1} с', pauses.length, comma(saved)) : tr('не найдены')}</small></div>
            <Slider label={tr('Длиннее')} unit={tr('с')} min={0.3} max={2} step={0.1} value={min} onChange={setMin} />
            <button type="button" className="wide" disabled={!pauses.length} onClick={() => cut(pauseRanges(pauses))}>{tr('Убрать паузы')}</button>
          </div>
          {fillers.length > 0 && (
            <div className="trim-box">
              <h3 className="sub">{tr('Лишние слова')}</h3>
              <div className="chips">
                {fillers.map(f => <button type="button" key={f.name} aria-pressed={picked.includes(f)} onClick={() => toggle(f.name, f.safe)}>{tr(f.name)} <small>{f.places.length}</small></button>)}
              </div>
              <button type="button" className="wide" disabled={!picked.length} onClick={() => cut(picked.flatMap(f => f.places.map(p => wordRange(words, p[0], p.at(-1)!))))}>{tr('Вырезать отмеченные')}</button>
            </div>
          )}
          <Transcript words={words} pauses={pauses} first={first} last={last} onChoose={setChosen} onRemove={removeChosen} onPause={i => cut(pauseRanges([pauses[i]]))} />
          {first !== null && last !== null && (
            <div className="words-bar">
              <button type="button" className="primary" onClick={removeChosen}>{tr('Вырезать')} {last > first ? tr('слов: {0}', last - first + 1) : tr('слово')}</button>
              <button type="button" className="quiet" onClick={() => setChosen(null)}>{tr('Снять')}</button>
            </div>
          )}
          <Check label={tr('Чередовать крупность')} value={closer} onChange={setCloser} />
          <p className="hint">{tr('Каждый второй кусок станет чуть крупнее, и склейки будут выглядеть как смена камеры. Включите до вырезания.')}</p>
          <button type="button" className="wide" onClick={() => {
            placeCaptions(words, 4, CAPTION_PRESETS[1].style, Math.min(...track.clips.map(c => c.start)), Math.max(...track.clips.map(clipEnd)))
            useStore.setState({ panel: 'captions' })
          }}>{tr('Сделать субтитры из этого текста')}</button>
        </>
      )}
      {tracks.length > 1 && <Select label={tr('Дорожка с речью')} value={track.id} onChange={setTrackId} options={tracks.map(t => [t.id, media.find(m => m.id === talking(t).find(heard)?.mediaId)?.name ?? tr(t.name)])} />}
    </>
  )
}

interface TranscriptProps {
  words: ReturnType<typeof wordsOnTrack>
  pauses: ReturnType<typeof findPauses>
  first: number | null
  last: number | null
  onChoose: (v: { from: number; to: number } | null) => void
  onRemove: () => void
  onPause: (i: number) => void
}

function Transcript({ words, pauses, first, last, onChoose, onRemove, onPause }: TranscriptProps) {
  const box = useRef<HTMLDivElement>(null)
  const anchor = useRef<number | null>(null)
  // The word that sounds is marked without drawing the whole text again.
  useEffect(() => {
    let marked: Element | null = null
    const mark = () => {
      const t = player.time + 0.02
      let lo = 0
      let hi = words.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (words[mid].start <= t) lo = mid + 1
        else hi = mid
      }
      const now = lo && t < words[lo - 1].end + 0.3 ? box.current?.querySelector(`[data-i="${lo - 1}"]`) ?? null : null
      if (now === marked) return
      marked?.removeAttribute('data-now')
      now?.setAttribute('data-now', '')
      if (now && player.playing) now.scrollIntoView({ block: 'nearest' })
      marked = now
    }
    mark()
    return player.subscribe(mark)
  }, [words])

  const at = (e: { clientX: number; clientY: number }) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-i]')
    return el && box.current?.contains(el) ? Number(el.dataset.i) : null
  }
  const onDown = (e: PointerEvent) => {
    const i = at(e)
    if (e.button !== 0 || i === null) return
    box.current!.focus({ preventScroll: true })
    if (e.pointerType === 'touch') return
    e.preventDefault()
    if (e.shiftKey && first !== null) return onChoose({ from: anchor.current ?? first, to: i })
    anchor.current = i
    onChoose({ from: i, to: i })
    player.seek(words[i].start + 0.01)
    const move = (ev: globalThis.PointerEvent) => {
      const to = at(ev)
      if (to !== null) onChoose({ from: i, to })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  /** With a finger the first tap takes a word, the next one stretches the choice up to it. */
  const onTap = (e: React.MouseEvent) => {
    if ((e.nativeEvent as globalThis.PointerEvent).pointerType !== 'touch') return
    const i = at(e)
    if (i === null) return
    if (first !== null && last !== null && i >= first && i <= last) return onChoose(null)
    onChoose({ from: first === null ? i : Math.min(first, i), to: last === null ? i : Math.max(last, i) })
    if (first === null) player.seek(words[i].start + 0.01)
  }

  const chips = useMemo(() => new Map(pauses.map((p, i) => [p.before, { ...p, i }])), [pauses])
  const chip = (before: number) => {
    const p = chips.get(before)
    return p && <button type="button" className="pause" data-noisy={p.noisy || undefined} title={p.noisy ? tr('Здесь есть звук, но не слово. Щёлкните, чтобы вырезать') : tr('Пауза. Щёлкните, чтобы вырезать')} onClick={() => onPause(p.i)}>{comma(p.end - p.start)}</button>
  }
  return (
    <div className="transcript" ref={box} tabIndex={0} role="group" aria-label={tr('Текст')} onPointerDown={onDown} onClick={onTap} onKeyDown={e => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        e.stopPropagation()
        onRemove()
      } else if (e.key === 'Escape') {
        e.stopPropagation()
        onChoose(null)
      } else if (e.key.startsWith('Arrow') && first !== null) {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
        if (!step) return
        e.preventDefault()
        e.stopPropagation()
        const to = Math.min(words.length - 1, Math.max(0, (step < 0 ? first : last!) + step))
        onChoose(e.shiftKey ? { from: step < 0 ? last! : first, to } : { from: to, to })
        player.seek(words[to].start + 0.01)
      }
    }}>
      {words.map((w, i) => (
        <span key={`${w.clipId}:${w.index}`}>{chip(i)}<span data-i={i} data-on={(first !== null && i >= first && i <= last!) || undefined}>{w.text}</span> </span>
      ))}
      {chip(words.length)}
    </div>
  )
}
