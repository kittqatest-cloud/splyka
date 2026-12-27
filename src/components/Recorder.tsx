// Records a voice from the microphone while the project plays without sound.
import { useEffect, useRef, useState } from 'react'
import { player } from '../engine/player.ts'
import { notify, placeRecording, report } from '../store.ts'
import { clock, Check } from './fields.tsx'
import { Icon } from './Icon.tsx'
import { locale, tr } from '../lang.ts'

/** Browsers give the microphone only to pages with a safe address. On a phone the address is a plain one. */
export const canRecord = !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'

export function Recorder() {
  const [running, setRunning] = useState<{ stop: () => void; began: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [play, setPlay] = useState(true)
  const [seconds, setSeconds] = useState(0)
  const level = useRef<HTMLElement>(null)
  const active = useRef<(() => void) | null>(null)
  useEffect(() => () => active.current?.(), [])
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setSeconds((performance.now() - running.began) / 1000), 200)
    return () => clearInterval(timer)
  }, [running])

  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } })
      const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 192000 })
      const parts: Blob[] = []
      const at = player.time
      const context = new AudioContext()
      const meter = context.createAnalyser()
      context.createMediaStreamSource(stream).connect(meter)
      const data = new Float32Array(meter.fftSize)
      let frame = 0
      const show = () => {
        meter.getFloatTimeDomainData(data)
        const top = data.reduce((n, v) => Math.max(n, Math.abs(v)), 0)
        if (level.current) level.current.style.width = `${Math.min(100, Math.sqrt(top) * 100)}%`
        frame = requestAnimationFrame(show)
      }
      recorder.ondataavailable = e => parts.push(e.data)
      recorder.onstop = () => {
        cancelAnimationFrame(frame)
        stream.getTracks().forEach(t => t.stop())
        void context.close()
        player.pause()
        player.silent = false
        active.current = null
        setRunning(null)
        setBusy(true)
        const file = new File(parts, tr('Запись {0}.webm', new Date().toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })), { type: recorder.mimeType })
        placeRecording(file, at).then(() => notify(tr('Запись стоит на таймлайне. Шум уберёт «Очистка голоса» в настройках клипа.')), report).finally(() => setBusy(false))
      }
      recorder.start()
      show()
      if (play) {
        player.silent = true
        player.play()
      }
      const stop = () => recorder.state !== 'inactive' && recorder.stop()
      active.current = stop
      setSeconds(0)
      setRunning({ stop, began: performance.now() })
    } catch (error) {
      const name = (error as Error).name
      report(name === 'NotAllowedError' ? tr('Нет доступа к микрофону. Разрешите его в адресной строке браузера.') : name === 'NotFoundError' ? tr('Микрофон не найден.') : error)
    }
  }
  if (!canRecord) return null
  return (
    <div className="recorder">
      <h3 className="sub">{tr('Записать свой голос')}</h3>
      {running ? (
        <>
          <button type="button" className="wide recording" onClick={running.stop}><i />{tr('Закончить,')} {clock(seconds)}</button>
          <div className="level"><i ref={level} /></div>
        </>
      ) : <button type="button" className="wide" disabled={busy} onClick={start}><Icon name="voice" size={16} />{busy ? tr('Готовлю запись…') : tr('Начать запись')}</button>}
      <Check label={tr('Показывать ролик во время записи')} value={play} onChange={setPlay} />
    </div>
  )
}
