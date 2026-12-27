import qrcode from 'qrcode-generator'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PhoneAccess } from '../../shared/types.ts'
import { api } from '../api.ts'
import { report } from '../store.ts'
import { Check, Select } from './fields.tsx'
import { tr } from '../lang.ts'

/** Turns on the access from a phone and shows the code to scan. */
export function PhoneDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [access, setAccess] = useState<PhoneAccess | null>(null)
  const [chosen, setChosen] = useState('')
  useEffect(() => {
    dialog.current!.showModal()
    const load = () => api.phone().then(setAccess, () => {})
    void load()
    const timer = setInterval(load, 2000)
    return () => clearInterval(timer)
  }, [])

  const address = access?.addresses.find(a => a.address === chosen)?.address ?? access?.addresses[0]?.address
  const place = address && `${address}:${access!.port}`
  const url = place && `http://${place}/pair#${access!.code}`
  const picture = useMemo(() => {
    if (!url) return null
    const qr = qrcode(0, 'M')
    qr.addData(url)
    qr.make()
    const n = qr.getModuleCount()
    let path = ''
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`
    return <svg className="qr" viewBox={`-3 -3 ${n + 6} ${n + 6}`} role="img" aria-label={tr('QR-код для телефона')}><rect x="-3" y="-3" width={n + 6} height={n + 6} fill="#fff" /><path d={path} fill="#000" shapeRendering="crispEdges" /></svg>
  }, [url])

  return (
    <dialog ref={dialog} className="export phone-dialog" onClose={onClose}>
      <h2>{tr('Работа с телефона')}</h2>
      {access && <Check label={tr('Пускать телефон в редактор')} value={access.on} onChange={on => (on ? api.startPhone() : api.stopPhone()).then(setAccess, report)} />}
      {!access?.on ? (
        <p className="hint">{tr('Телефон откроет эту же Splyka в браузере: свои видео, титры и монтаж на телефоне, а вся обработка на компьютере. Нужна одна сеть Wi‑Fi. Доступ выключается, когда вы закрываете Splyka.')}</p>
      ) : !place ? <p className="error">{tr('Компьютер не подключён к домашней сети.')}</p> : (
        <>
          <div className="pairing">
            {picture}
            <ol>
              <li>{tr('Подключите телефон к той же сети Wi‑Fi.')}</li>
              <li>{tr('Наведите на код камеру телефона и откройте ссылку.')}</li>
              <li>{tr('Нажмите «Подключить».')}</li>
            </ol>
          </div>
          <p className="hint">{tr('Без камеры: откройте')} <b>{place}</b> {tr('и введите код')} <b className="code">{access.code.slice(0, 4)} {access.code.slice(4)}</b></p>
          {access.addresses.length > 1 && <Select label={tr('Сеть')} value={address!} onChange={setChosen} options={access.addresses.map(a => [a.address, `${a.name}, ${a.address}`])} />}
          <Check label={tr('Включать доступ при каждом запуске')} value={access.always} onChange={on => api.keepPhone(on).then(setAccess, report)} />
          <p className="hint">{tr('Чтобы Splyka открывалась с экрана iPhone: в Safari нажмите «Поделиться», затем «На экран „Домой“». Если там есть переключатель «Открывать как веб-приложение», выключите его: иначе готовый ролик неудобно сохранять.')}</p>
          <p role="status">{access.seen ? <b>{tr('Телефон подключён.')}</b> : access.phones ? tr('Подключали телефонов: {0}. Повторный код им не нужен.', access.phones) : tr('Жду телефон…')}</p>
          <p className="hint">{tr('Не открывается? Разрешите Node.js в окне брандмауэра Windows и включайте доступ только в домашней сети: в чужой данные могут перехватить.')}</p>
        </>
      )}
      <footer>
        {!!access?.phones && <button type="button" className="quiet" onClick={() => api.stopPhone(true).then(setAccess, report)}>{tr('Забыть все телефоны')}</button>}
        <button type="button" onClick={() => dialog.current!.close()}>{tr('Закрыть')}</button>
      </footer>
    </dialog>
  )
}
