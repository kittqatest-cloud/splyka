import { useEffect, useRef } from 'react'

const GROUPS: [string, [string, string][]][] = [
  ['Просмотр', [['Пробел', 'Смотреть или остановить'], ['← →', 'На кадр назад или вперёд'], ['Shift + ← →', 'На секунду'], ['Home, End', 'В начало, в конец'], ['F', 'На весь экран']]],
  ['Клипы', [['S', 'Разрезать под курсором'], ['Ctrl + C, X, V', 'Копировать, вырезать, вставить'], ['Ctrl + Shift + V', 'Вставить настройки клипа'], ['Ctrl + D', 'Дублировать'], ['Delete', 'Удалить'], ['Shift + Delete', 'Удалить и сдвинуть остальное'], ['Ctrl + A', 'Выделить все'], ['Esc', 'Снять выделение']]],
  ['Правка', [['Ctrl + Z', 'Отменить'], ['Ctrl + Shift + Z', 'Вернуть'], ['M', 'Метка под курсором'], ['Ctrl + колесо', 'Масштаб таймлайна'], ['?', 'Это окно']]],
]

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current!.showModal(), [])
  return (
    <dialog ref={dialog} className="dialog shortcuts" onClose={onClose} onClick={e => e.target === e.currentTarget && e.currentTarget.close()}>
      <h2>Горячие клавиши</h2>
      <div>
        {GROUPS.map(([name, keys]) => (
          <section key={name}>
            <h3>{name}</h3>
            <dl>{keys.map(([key, what]) => <div key={key}><dt>{key.split(' + ').map((k, i) => <kbd key={i}>{k}</kbd>)}</dt><dd>{what}</dd></div>)}</dl>
          </section>
        ))}
      </div>
      <footer><button type="button" onClick={() => dialog.current!.close()}>Закрыть</button></footer>
    </dialog>
  )
}
