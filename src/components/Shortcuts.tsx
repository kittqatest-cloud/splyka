import { useEffect, useRef } from 'react'
import { tr } from '../lang.ts'

const GROUPS: [string, [string, string][]][] = [
  [tr('Просмотр'), [[tr('Пробел'), tr('Смотреть или остановить')], ['← →', tr('На кадр назад или вперёд')], ['Shift + ← →', tr('На секунду')], ['Home, End', tr('В начало, в конец')], ['F', tr('На весь экран')]]],
  [tr('Клипы'), [['S', tr('Разрезать под курсором')], ['Ctrl + C, X, V', tr('Копировать, вырезать, вставить')], ['Ctrl + Shift + V', tr('Вставить настройки клипа')], ['Ctrl + D', tr('Дублировать')], ['Delete', tr('Удалить')], ['Shift + Delete', tr('Удалить и сдвинуть остальное')], ['Ctrl + A', tr('Выделить все')], ['Esc', tr('Снять выделение')]]],
  [tr('Правка'), [['Ctrl + Z', tr('Отменить')], ['Ctrl + Shift + Z', tr('Вернуть')], ['M', tr('Метка под курсором')], [tr('Ctrl + колесо'), tr('Масштаб таймлайна')], ['?', tr('Это окно')]]],
]

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current!.showModal(), [])
  return (
    <dialog ref={dialog} className="dialog shortcuts" onClose={onClose} onClick={e => e.target === e.currentTarget && e.currentTarget.close()}>
      <h2>{tr('Горячие клавиши')}</h2>
      <div>
        {GROUPS.map(([name, keys]) => (
          <section key={name}>
            <h3>{name}</h3>
            <dl>{keys.map(([key, what]) => <div key={key}><dt>{key.split(' + ').map((k, i) => <kbd key={i}>{k}</kbd>)}</dt><dd>{what}</dd></div>)}</dl>
          </section>
        ))}
      </div>
      <footer><button type="button" onClick={() => dialog.current!.close()}>{tr('Закрыть')}</button></footer>
    </dialog>
  )
}
