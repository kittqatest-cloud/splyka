import { useEffect, useState } from 'react'
import type { Voice } from '../../shared/types.ts'
import { api } from '../api.ts'
import { player } from '../engine/player.ts'
import { notify, report, speak, useStore } from '../store.ts'
import { Select, Slider } from './fields.tsx'

// Kept outside the component, so that the text survives a switch to another tab.
let draft = ''
let chosen = ''
let pace = 1

/** Fills the panel from a title on the timeline. */
export function prepareSpeech(text: string) {
  draft = text
  useStore.setState({ panel: 'voice' })
}

export function VoicePanel() {
  const [voices, setVoices] = useState<Voice[] | null>(null)
  const [text, setText] = useState(draft)
  const [voice, setVoice] = useState(chosen)
  const [speed, setSpeed] = useState(pace)
  const [busy, setBusy] = useState(false)
  useEffect(() => void api.voices().then(list => {
    setVoices(list)
    setVoice(v => v || list[0]?.id || '')
  }, report), [])
  useEffect(() => {
    draft = text
    chosen = voice
    pace = speed
  }, [text, voice, speed])

  const start = async () => {
    setBusy(true)
    const at = player.time
    try {
      await speak(text, voice, speed, at)
      notify('Запись стоит на таймлайне.')
    } catch (error) {
      report(error)
    } finally {
      setBusy(false)
    }
  }

  if (voices && !voices.length) return <p className="hint">Голоса не скачаны. Запустите npm run setup в папке программы.</p>
  return (
    <>
      <textarea aria-label="Текст для озвучки" rows={6} maxLength={5000} placeholder="Что сказать за кадром" value={text} onChange={e => setText(e.target.value)} />
      <Select label="Голос" value={voice} onChange={setVoice} options={(voices ?? []).map(v => [v.id, v.name])} />
      <Slider label="Темп" unit="x" min={0.6} max={1.6} step={0.05} value={speed} onChange={setSpeed} />
      <button type="button" className="wide" disabled={busy || !text.trim() || !voice} onClick={start}>{busy ? 'Озвучиваю…' : 'Озвучить'}</button>
      <p className="hint">Язык определяется сам: русский, украинский или английский. Запись встанет на звуковую дорожку там, где стоит курсор.</p>
    </>
  )
}
